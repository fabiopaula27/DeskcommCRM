/**
 * POST /api/v1/agenda/aviso/atendente/teste — "Enviar teste" do bloco
 * "Aviso de mensagem atendente".
 *
 * Manda o texto SALVO (ou o padrão), com valores de exemplo, ao WhatsApp de
 * quem clicou (`user_organizations.whatsapp_e164`, cadastrado em Equipe ›
 * Atendimento), pela MESMA conexão e pela MESMA fila de condições do teste do
 * aviso de agendamento (`lib/escalacao/aviso-de-teste.ts`). Balde próprio de
 * três por hora por organização. Recusa do envio volta 200 com o motivo, como
 * o teste do aviso de agendamento.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { createSupabaseAvisoDeAgendamentoDb } from "@/lib/agenda/aviso-de-agendamento";
import { dataEHora } from "@/lib/agenda/aviso-ao-atendente";
import { renderizarAvisoAoAtendente } from "@/lib/agenda/texto-do-aviso-ao-atendente";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { criarPacingDoCanal } from "@/lib/agent-engine/pacing/ledger-supabase";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { createSupabaseAvisoDb, mascara } from "@/lib/escalacao/aviso-ao-suporte";
import { criarTransporteDoAviso } from "@/lib/escalacao/aviso-ao-suporte.handler";
import { enviarAvisoDeTeste } from "@/lib/escalacao/aviso-de-teste";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const TESTES_POR_HORA = 3;
const JANELA_SEGUNDOS = 3600;
const RECURSO = "config_aviso_de_agendamento";

export async function POST(_req: NextRequest): Promise<Response> {
  // PRIMEIRO passo: o teste gasta uma mensagem do número do cliente.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: RECURSO });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  // ⚠️ Service role: organização e usuário vêm da SESSÃO; toda leitura filtra os dois.
  const admin = createAdminClient();
  const { data: membro, error: erroMembro } = await admin
    .from("user_organizations")
    .select("whatsapp_e164")
    .eq("organization_id", orgId)
    .eq("user_id", authz.user.id)
    .maybeSingle();
  if (erroMembro) return fail("internal_error", t("Não foi possível ler o seu WhatsApp."), 500, { requestId });
  const telefone = (membro as { whatsapp_e164?: string | null } | null)?.whatsapp_e164 ?? null;
  if (!telefone) {
    return fail("sem_whatsapp", t("Cadastre seu WhatsApp em Equipe › Atendimento"), 422, { requestId });
  }

  const avisoDb = createSupabaseAvisoDb(admin);
  const agendaDb = createSupabaseAvisoDeAgendamentoDb(admin, avisoDb);
  let canal: string | null;
  let template: string | null;
  let fuso: string;
  try {
    const [cfg, linha, fusoLido] = await Promise.all([
      agendaDb.carregaConfig(orgId),
      admin.from("config_aviso_de_agendamento").select("atendente_template").eq("organization_id", orgId).maybeSingle(),
      agendaDb.fusoDaOrganizacao(orgId),
    ]);
    if (linha.error) throw new Error(linha.error.message);
    canal = cfg?.channel_session_id ?? null;
    template = (linha.data as { atendente_template?: string | null } | null)?.atendente_template ?? null;
    fuso = fusoLido;
  } catch {
    return fail("internal_error", t("Não foi possível ler a configuração do aviso."), 500, { requestId });
  }
  if (!canal) {
    return fail(
      "aviso_nao_configurado",
      t("Escolha a conexão do aviso de agendamento e salve antes de mandar o teste."),
      422,
      { requestId },
    );
  }

  const balde = await checkRateLimit(`aviso-atendente-teste:${orgId}`, TESTES_POR_HORA, JANELA_SEGUNDOS);
  if (!balde.allowed) {
    return fail("rate_limited", t("Você já mandou três testes nesta hora. Espere um pouco antes do próximo."), 429, {
      requestId,
      headers: {
        "Retry-After": String(JANELA_SEGUNDOS),
        "X-RateLimit-Limit": String(balde.limit),
        "X-RateLimit-Remaining": String(Math.max(0, balde.limit - balde.count)),
      },
    });
  }

  const agora = new Date();
  const exemplo = dataEHora(new Date(agora.getTime() + 24 * 60 * 60 * 1000), fuso);
  const resultado = await enviarAvisoDeTeste(
    {
      db: avisoDb,
      transporte: await criarTransporteDoAviso(admin),
      pacing: await criarPacingDoCanal(admin),
      clock: () => agora,
      urlPublica: env.NEXT_PUBLIC_APP_URL,
    },
    {
      organizationId: orgId,
      channelSessionId: canal,
      telefone,
      corpo: () =>
        `[${t("Teste")}] ` +
        renderizarAvisoAoAtendente(template, {
          atendente: authz.user.full_name || t("Atendente"),
          cliente: "Maria Exemplo",
          participantes: "Maria Exemplo, João Exemplo",
          servico: t("Reunião de exemplo"),
          data: exemplo.data,
          hora: exemplo.hora,
          acao: "marcado",
        }),
    },
  );

  void audit({
    action: "agenda.aviso_atendente_teste",
    organizationId: orgId,
    actorUserId: authz.user.id,
    resourceType: RECURSO,
    resourceId: orgId,
    metadata: {
      destino_mascarado: mascara(telefone),
      canal,
      enviado: resultado.enviado,
      ...(resultado.enviado ? {} : { motivo: resultado.codigo }),
    },
  });

  return ok(resultado, { requestId });
}
