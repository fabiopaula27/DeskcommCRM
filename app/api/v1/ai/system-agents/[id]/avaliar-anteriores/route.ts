/**
 * GET  /api/v1/ai/system-agents/:id/avaliar-anteriores?dias=N — prévia (manager+, 20/min):
 *   `{ total, total_limitado, cabem_hoje, limite_diario, ja_avaliadas }` (total ≤ 200).
 * POST /api/v1/ai/system-agents/:id/avaliar-anteriores `{ dias }` — enfileira
 *   agora até `cabem_hoje` avaliações (admin, o papel que edita o agente, 3/min):
 *   `{ enfileiradas, ja_na_fila, ha_mais, cabem_hoje }`. Audit `atendimento.avaliacao_retroativa`.
 *
 * Só para o agente do path, `kind='atendimento'`, ligado, da organização da
 * sessão. Enfileira pelo MESMO caminho do cron (`enfileirarAvaliacoes`), e as
 * candidatas já excluem job pending/running e cada job leva `source_event_id`
 * determinístico (agente+conversa+última mensagem+dia) — dois pedidos, mesmo
 * simultâneos, viram um job só; a cota desconta os jobs na fila.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { UUID_RX } from "@/lib/agente-do-sistema/api";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { fusoDaOrganizacao } from "@/lib/agent-engine/agent/fuso-da-org";
import {
  DIAS_MAX,
  DIAS_MIN,
  loteParaEnfileirar,
  previaDeAnteriores,
  type AgenteParaAnteriores,
} from "@/lib/avaliacao-atendimento/anteriores";
import { enfileirarAvaliacoes } from "@/lib/avaliacao-atendimento/enfileirar";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ id: string }> };

const diasSchema = z.coerce.number().int().min(DIAS_MIN).max(DIAS_MAX);
const postSchema = z.object({ dias: z.number().int().min(DIAS_MIN).max(DIAS_MAX) }).strict();

const CLIQUES_POR_MINUTO = 3;
const PREVIAS_POR_MINUTO = 20;
const JANELA_SEGUNDOS = 60;

function limitado(balde: { limit: number; count: number }, requestId: string): Response {
  return fail("rate_limited", "Muitos pedidos seguidos. Espere um minuto.", 429, {
    requestId,
    headers: {
      "Retry-After": String(JANELA_SEGUNDOS),
      "X-RateLimit-Limit": String(balde.limit),
      "X-RateLimit-Remaining": String(Math.max(0, balde.limit - balde.count)),
    },
  });
}

type Carga = { ok: true; agente: AgenteParaAnteriores } | { ok: false; response: Response };

async function carregarAgente(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  id: string,
  requestId: string,
): Promise<Carga> {
  const { data, error } = await admin
    .from("system_agents")
    .select("id, organization_id, kind, enabled, pipeline_ids, evaluation_settings, daily_run_limit")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return { ok: false, response: fail("internal_error", "Erro ao buscar agente do sistema.", 500, { requestId }) };
  if (!data) return { ok: false, response: fail("not_found", "Agente do sistema não encontrado.", 404, { requestId }) };
  const ag = data as AgenteParaAnteriores & { kind: string; enabled: boolean };
  if (ag.kind !== "atendimento") {
    return {
      ok: false,
      response: fail("state_conflict", "Só o agente de atendimento avalia conversas.", 409, {
        requestId,
        details: { motivo: "nao_e_atendimento" },
      }),
    };
  }
  if (!ag.enabled) {
    return {
      ok: false,
      response: fail("state_conflict", "Ligue o agente antes de avaliar conversas anteriores.", 409, {
        requestId,
        details: { motivo: "desligado" },
      }),
    };
  }
  return { ok: true, agente: ag };
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("manager", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;

  const dias = diasSchema.safeParse(req.nextUrl.searchParams.get("dias") ?? undefined);
  if (!dias.success) {
    return fail("validation_failed", `dias deve ser um inteiro de ${DIAS_MIN} a ${DIAS_MAX}.`, 422, { requestId });
  }

  const balde = await checkRateLimit(`avaliar-anteriores-previa:${authz.org.orgId}:${id}`, PREVIAS_POR_MINUTO, JANELA_SEGUNDOS);
  if (!balde.allowed) return limitado(balde, requestId);

  const admin = createAdminClient();
  const carga = await carregarAgente(admin, authz.org.orgId, id, requestId);
  if (!carga.ok) return carga.response;

  try {
    const pool = getRequestPool();
    const fuso = await fusoDaOrganizacao(pool, authz.org.orgId);
    const p = await previaDeAnteriores(admin, carga.agente, dias.data, new Date(), fuso);
    return ok(
      {
        total: p.total,
        total_limitado: p.total_limitado,
        cabem_hoje: p.cabem_hoje,
        limite_diario: p.limite_diario,
        ja_avaliadas: p.ja_avaliadas,
      },
      { requestId },
    );
  } catch (err) {
    logger.error("[avaliar-anteriores] prévia falhou", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", "Erro ao calcular a prévia.", 500, { requestId });
  }
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("admin", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", "Body JSON inválido.", 400, { requestId });
  }
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", `dias deve ser um inteiro de ${DIAS_MIN} a ${DIAS_MAX}.`, 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const balde = await checkRateLimit(`avaliar-anteriores:${orgId}:${id}`, CLIQUES_POR_MINUTO, JANELA_SEGUNDOS);
  if (!balde.allowed) return limitado(balde, requestId);

  const admin = createAdminClient();
  const carga = await carregarAgente(admin, orgId, id, requestId);
  if (!carga.ok) return carga.response;

  const pool = getRequestPool();
  const agora = new Date();
  let sel;
  try {
    const fuso = await fusoDaOrganizacao(pool, orgId);
    sel = await loteParaEnfileirar(admin, carga.agente, parsed.data.dias, agora, fuso);
  } catch (err) {
    logger.error("[avaliar-anteriores] seleção falhou", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", "Erro ao selecionar conversas.", 500, { requestId });
  }

  const { enfileirados, falhas, repetidos } =
    sel.lote.length > 0
      ? await enfileirarAvaliacoes(pool, sel.lote, requestId, { dedupeDoDia: agora })
      : { enfileirados: 0, falhas: 0, repetidos: 0 };

  if (enfileirados > 0) {
    void audit({
      action: "atendimento.avaliacao_retroativa",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "system_agent",
      resourceId: id,
      requestId,
      metadata: { dias: parsed.data.dias, enfileiradas: enfileirados, falhas, ja_na_fila: repetidos },
    });
  }

  return ok(
    {
      enfileiradas: enfileirados,
      ja_na_fila: repetidos,
      // null = a cota do dia já estava esgotada; nada foi varrido.
      ha_mais: sel.cota.cabem_hoje > 0 ? sel.ha_mais : null,
      cabem_hoje: Math.max(0, sel.cota.cabem_hoje - enfileirados),
    },
    { requestId },
  );
}
