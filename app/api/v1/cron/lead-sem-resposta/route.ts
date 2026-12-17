/**
 * GET/POST /api/v1/cron/lead-sem-resposta — avisa o atendente responsável no
 * WhatsApp quando o lead passou do prazo sem resposta e, se a organização
 * ligou, deixa a IA responder o lead UMA vez sem tirar a conversa dele.
 *
 * A regra pura (quem vence, a âncora, a marca) mora em
 * `lib/escalacao/lead-sem-resposta.ts`; os efeitos, em
 * `lib/escalacao/lead-sem-resposta.handler.ts`. Aqui só há borda: auth,
 * varredura das organizações com o bloco ligado (operantes) e a auditoria.
 *
 * Cadência: 5 em 5 minutos, a mesma do irmão `handoff-devolucao` — o prazo
 * mínimo é 5 min.
 *
 * Auth: mesmo contrato dos demais crons (Bearer INTERNAL_CRON_SECRET|
 * INTERNAL_SECRET, fail-closed). Audita SÓ quando houve efeito (alerta enviado
 * ou resposta enfileirada) — `tests/unit/cron-audita-so-quando-ha-efeito.test.ts`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { orgsComLeadSemResposta, processarLeadSemResposta } from "@/lib/escalacao/lead-sem-resposta.handler";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export interface RodadaDoLeadSemResposta {
  organizacoes: number;
  alertas: number;
  respostas: number;
  adiados: number;
  falhas: number;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  let orgIds: string[];
  try {
    orgIds = await orgsComLeadSemResposta(admin);
  } catch (err) {
    logger.error("[lead-sem-resposta] varredura falhou", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", "Failed to scan organizations.", 500, { requestId });
  }

  const rodada: RodadaDoLeadSemResposta = { organizacoes: orgIds.length, alertas: 0, respostas: 0, adiados: 0, falhas: 0 };
  const agora = new Date();
  for (const orgId of orgIds) {
    try {
      const r = await processarLeadSemResposta(admin, { orgId, agora });
      rodada.alertas += r.alertas;
      rodada.respostas += r.respostas;
      rodada.adiados += r.adiados;
    } catch (err) {
      rodada.falhas++;
      logger.error("[lead-sem-resposta] organização falhou", {
        organization_id: orgId,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
  }

  // Rodada sem alerta nem resposta não é mutação e não ocupa linha de auditoria.
  if (rodada.alertas > 0 || rodada.respostas > 0) {
    void audit({
      action: "routing.lead_sem_resposta",
      organizationId: null,
      bypassedRls: true,
      metadata: { ...rodada },
      requestId,
    });
  }

  return ok(rodada, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
