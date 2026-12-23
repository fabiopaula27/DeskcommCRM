/** GET /api/v1/reports/atendimento-v2/canais — lista do bloco (migration 9136). */
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { consultarBloco } from "@/lib/relatorio-atendimento/consulta";
import {
  erroDeConsulta,
  lerContextoV2,
  metaDoRelatorio,
  respostaIndisponivel,
} from "@/lib/relatorio-atendimento/rota";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const lido = await lerContextoV2(req);
  if (!lido.ok) return lido.response;
  const { ctx } = lido;

  const r = await consultarBloco(ctx.admin, ctx.orgId, "canais", ctx.filtros, ctx.tz);
  if (!r.ok) return r.motivo === "indisponivel" ? respostaIndisponivel(ctx) : erroDeConsulta(ctx);
  const data = r.data;
  return ok(data, { requestId: ctx.requestId, meta: metaDoRelatorio(ctx) });
}
