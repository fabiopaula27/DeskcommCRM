/**
 * GET /api/v1/ai/system-agents/:id/runs — as últimas 100 execuções e o resumo
 * de 7 dias (manager+). Só leitura: sem requireSupportWrite nem audit.
 *
 * Nenhum campo traz texto de mensagem (RUN_COLUMNS é lista fechada). O resumo:
 *  - `execucoes`/`agiu`/`custo_usd_micros`: últimos 7 dias, sem os `pulado:*`
 *    (pulado não chamou o modelo, então não é execução);
 *  - `limite_atingido_hoje`: execuções de HOJE no fuso da organização, contadas
 *    como o worker conta (sem `pulado:*`), contra `daily_run_limit`.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { RUN_COLUMNS, UUID_RX } from "@/lib/agente-do-sistema/api";
import { dentroDoLimite, inicioDoDia } from "@/lib/agente-do-sistema/regras";
import { fusoDaOrganizacao } from "@/lib/propostas/data-no-fuso";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ id: string }> };

const SETE_DIAS_MS = 7 * 86_400_000;
/** O PostgREST corta cada leitura em max_rows (1000): o custo é somado por páginas. */
const PAGINA = 1000;
const MAX_PAGINAS = 20;

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("manager", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;
  const admin = createAdminClient();

  const { data: agente, error: agErr } = await admin
    .from("system_agents")
    .select("id, daily_run_limit")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (agErr) return fail("internal_error", "Erro ao buscar agente do sistema.", 500, { requestId });
  if (!agente) return fail("not_found", "Agente do sistema não encontrado.", 404, { requestId });

  // Duas réguas de tempo, de propósito: os 7 dias são janela MÓVEL (agora − 7×24h,
  // sem fuso), enquanto "hoje" começa à meia-noite no fuso da organização — é o
  // mesmo dia que o worker usa para o daily_run_limit.
  const agora = new Date();
  const fuso = await fusoDaOrganizacao(admin, organizationId);
  const hoje = inicioDoDia(agora, fuso).toISOString();
  const seteDias = new Date(agora.getTime() - SETE_DIAS_MS).toISOString();

  const contar = (desde: string, soAgiu: boolean) => {
    let q = admin
      .from("system_agent_runs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("system_agent_id", id)
      .gte("created_at", desde)
      .not("outcome", "like", "pulado:%");
    if (soAgiu) q = q.eq("outcome", "agiu");
    return q;
  };

  const somarCusto = async (): Promise<number | null> => {
    let soma = 0;
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
      const de = pagina * PAGINA;
      const { data, error } = await admin
        .from("system_agent_runs")
        .select("cost_usd_micros")
        .eq("organization_id", organizationId)
        .eq("system_agent_id", id)
        .gte("created_at", seteDias)
        .not("outcome", "like", "pulado:%")
        .order("created_at", { ascending: true })
        .range(de, de + PAGINA - 1);
      if (error) return null;
      const linhas = (data ?? []) as Array<{ cost_usd_micros: number | string | null }>;
      soma += linhas.reduce((s, l) => s + (Number(l.cost_usd_micros) || 0), 0);
      if (linhas.length < PAGINA) return soma;
    }
    logger.warn("system_agent.runs: soma de custo parou no teto de páginas — valor parcial", {
      organization_id: organizationId,
      system_agent_id: id,
      max_linhas: MAX_PAGINAS * PAGINA,
    });
    return soma;
  };

  const [runs, execucoes, agiu, deHoje, custo] = await Promise.all([
    admin
      .from("system_agent_runs")
      .select(RUN_COLUMNS)
      .eq("organization_id", organizationId)
      .eq("system_agent_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    contar(seteDias, false),
    contar(seteDias, true),
    contar(hoje, false),
    somarCusto(),
  ]);
  if (runs.error || execucoes.error || agiu.error || deHoje.error || custo === null) {
    return fail("internal_error", "Erro ao ler o histórico do agente do sistema.", 500, { requestId });
  }

  const limite = (agente as { daily_run_limit: number }).daily_run_limit;
  const resumo = {
    execucoes: execucoes.count ?? 0,
    agiu: agiu.count ?? 0,
    custo_usd_micros: custo,
    limite_atingido_hoje: !dentroDoLimite(deHoje.count ?? 0, limite),
  };

  return ok({ runs: runs.data ?? [], resumo }, { requestId });
}
