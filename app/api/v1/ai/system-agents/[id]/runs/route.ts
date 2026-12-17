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
import { inicioDoDia } from "@/lib/agente-do-sistema/regras";
import { resumoDoAgente } from "@/lib/agente-do-sistema/resumo";
import { fusoDaOrganizacao } from "@/lib/propostas/data-no-fuso";

export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ id: string }> };

const SETE_DIAS_MS = 7 * 86_400_000;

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

  const [runs, resumo] = await Promise.all([
    admin
      .from("system_agent_runs")
      .select(RUN_COLUMNS)
      .eq("organization_id", organizationId)
      .eq("system_agent_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    resumoDoAgente(admin, organizationId, id, {
      limite: (agente as { daily_run_limit: number }).daily_run_limit,
      hoje,
      seteDias,
    }),
  ]);
  if (runs.error || !resumo) {
    return fail("internal_error", "Erro ao ler o histórico do agente do sistema.", 500, { requestId });
  }

  return ok({ runs: runs.data ?? [], resumo }, { requestId });
}
