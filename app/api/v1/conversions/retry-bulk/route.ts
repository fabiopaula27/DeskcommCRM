/**
 * POST /api/v1/conversions/retry-bulk — "Reenviar não enviados" do Histórico
 * de envios (Configurações › Conversões).
 *
 * Age sobre a lista FILTRADA que a pessoa vê (os mesmos filtros da tela) e só
 * sobre linhas que tentaram sair e não saíram (`ehReenviavel`). Cada linha passa
 * pelo MESMO caminho do reenvio por linha — `fn_solicitar_reenvio_conversao` —,
 * com o mesmo papel (admin) e a mesma auditoria por agendamento. Nunca cria
 * evento para lead que não tem linha no livro-razão — com UMA exceção nomeada:
 * o negócio que NASCEU numa etapa com regra antes do conserto que passou a
 * enviar o nascimento (`nascimentos-nao-enviados.ts`). Esse vem junto no mesmo
 * clique, depois das linhas comuns, dentro do mesmo teto, e só sai pelo
 * `ad_conversion.birth_backfill_requested` (o consumidor relê o livro-razão e o
 * `event_id` é o de sempre — a plataforma deduplica o que já tiver).
 *
 * `confirmar: false` é a prévia ("X eventos serão reenviados"): só conta.
 * A organização vem da sessão (`requireRole`), nunca do corpo.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  inicioDoPeriodo,
  LIMITE_DO_LOTE,
  lerFiltros,
  listarReenviaveis,
} from "@/lib/conversoes/historico";
import {
  EVENTO_DE_NASCIMENTO_PENDENTE,
  listarNascimentosNaoEnviados,
  negociosDosNascimentos,
  type NascimentoNaoEnviado,
} from "@/lib/conversoes/nascimentos-nao-enviados";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const LOTES_POR_HORA = 10;
const JANELA_SEGUNDOS = 3600;

const Corpo = z.object({
  filtros: z.record(z.string(), z.string().max(200)).default({}),
  confirmar: z.boolean().default(false),
});

export async function POST(req: Request) {
  const requestId = randomUUID();
  const corpo = Corpo.safeParse(await req.json().catch(() => null));
  if (!corpo.success) return fail("validation_failed", "Pedido inválido.", 400, { requestId });
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const authz = await requireRole("admin", { requestId, resource: "ad_conversion_dispatches" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  if (corpo.data.confirmar) {
    const balde = await checkRateLimit(
      `conversao-reenvio-lote:${orgId}`,
      LOTES_POR_HORA,
      JANELA_SEGUNDOS,
    );
    if (!balde.allowed) {
      // As janelas do limitador são alinhadas (floor(agora / janela)): o que
      // falta é o resto da janela corrente.
      const janela = balde.window_sec || JANELA_SEGUNDOS;
      const faltam = Math.max(1, janela - (Math.floor(Date.now() / 1000) % janela));
      return fail(
        "rate_limited",
        "Muitos reenvios em lote nesta hora. Espere um pouco e tente de novo.",
        429,
        {
          requestId,
          headers: {
            "Retry-After": String(faltam),
            "X-RateLimit-Limit": String(balde.limit),
            "X-RateLimit-Remaining": String(Math.max(0, balde.limit - balde.count)),
          },
        },
      );
    }
  }

  const admin = createAdminClient();
  const { pagina: _pagina, ...filtros } = lerFiltros(corpo.data.filtros);
  let selecao: Awaited<ReturnType<typeof listarReenviaveis>>;
  try {
    selecao = await listarReenviaveis(admin, orgId, filtros);
  } catch {
    return fail("internal_error", "Não foi possível ler os envios a reenviar.", 500, { requestId });
  }
  // Nascimentos que nunca saíram: só quando o filtro não exclui "não enviado"
  // e não há busca por texto (a busca é sobre linhas do livro-razão).
  let nascimentos: NascimentoNaoEnviado[] = [];
  const foraDoPrazo = new Set<string>();
  if ((filtros.situacao === "todas" || filtros.situacao === "nao_enviado") && !filtros.busca) {
    try {
      const de = inicioDoPeriodo(filtros.periodo);
      nascimentos = negociosDosNascimentos(
        await listarNascimentosNaoEnviados(
          admin,
          orgId,
          { from: de ? new Date(de) : new Date(0), to: new Date() },
          { plataforma: filtros.plataforma, evento: filtros.evento },
          { aoFicarForaDoPrazo: (n) => foraDoPrazo.add(n.leadId) },
        ),
      );
    } catch {
      return fail("internal_error", "Não foi possível ler os envios a reenviar.", 500, { requestId });
    }
  }
  const vagas = Math.max(0, LIMITE_DO_LOTE - selecao.itens.length);
  const nascimentosDoClique = nascimentos.slice(0, vagas);
  const resumoNascimentos = {
    nunca_enviados: nascimentos.length,
    nunca_enviados_a_enviar: nascimentosDoClique.length,
    // Negócios cujo nascimento já passou do prazo da plataforma (Meta 7 dias,
    // Google 90): não são enviados — virariam falha permanente.
    fora_do_prazo: [...foraDoPrazo].filter((id) => !nascimentos.some((n) => n.leadId === id)).length,
  };
  if (!corpo.data.confirmar)
    return ok(
      {
        elegiveis: selecao.elegiveis,
        no_minimo: selecao.noMinimo,
        a_reenviar: selecao.itens.length,
        agendados: 0,
        ...resumoNascimentos,
      },
      { requestId },
    );

  let agendados = 0;
  let falhas = 0;
  let recusados = 0;
  for (const item of selecao.itens) {
    const { data, error } = await admin.rpc("fn_solicitar_reenvio_conversao", {
      p_org: orgId,
      p_lead: item.leadId,
      ...(item.evento !== "Purchase" ? { p_event: item.evento } : {}),
    });
    if (error) {
      falhas++;
      continue;
    }
    if (!data) {
      // A RPC conferiu de novo e recusou (já enviado, reprocessamento em curso...).
      recusados++;
      continue;
    }
    agendados++;
    // Fire-and-forget, como manda a convenção de auditoria: a falha vira log,
    // nunca bloqueia nem atrasa a mutação principal.
    void Promise.resolve(
      audit({
        action: "ad_conversion.retry_requested",
        actorUserId: authz.user.id,
        organizationId: orgId,
        resourceType: "crm_leads",
        resourceId: item.leadId,
        requestId,
        metadata: { event_name: item.evento, bulk: true },
      }),
    ).catch((erro: unknown) =>
      logger.error("[conversions.retry-bulk] auditoria falhou", {
        requestId,
        detalhe: erro instanceof Error ? erro.message : String(erro),
      }),
    );
  }
  let nascimentosAgendados = 0;
  for (const n of nascimentosDoClique) {
    const { error } = await admin.rpc("emit_event", {
      p_organization_id: orgId,
      p_event_type: EVENTO_DE_NASCIMENTO_PENDENTE,
      p_entity_kind: "crm_lead",
      p_entity_id: n.leadId,
      p_payload: { stage_id: n.stageId, occurred_at: n.ocorridoEm },
      p_metadata: { request_id: requestId },
    });
    if (error) {
      falhas++;
      continue;
    }
    nascimentosAgendados++;
    void Promise.resolve(
      audit({
        action: "ad_conversion.birth_backfill_requested",
        actorUserId: authz.user.id,
        organizationId: orgId,
        resourceType: "crm_leads",
        resourceId: n.leadId,
        requestId,
        metadata: { stage_id: n.stageId, occurred_at: n.ocorridoEm, bulk: true },
      }),
    ).catch((erro: unknown) =>
      logger.error("[conversions.retry-bulk] auditoria falhou", {
        requestId,
        detalhe: erro instanceof Error ? erro.message : String(erro),
      }),
    );
  }
  return ok(
    {
      elegiveis: selecao.elegiveis,
      no_minimo: selecao.noMinimo,
      a_reenviar: selecao.itens.length,
      agendados: agendados + nascimentosAgendados,
      nunca_enviados_agendados: nascimentosAgendados,
      recusados,
      falhas,
      ...resumoNascimentos,
    },
    { requestId },
  );
}
