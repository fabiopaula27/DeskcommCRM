/** GET /api/v1/reports/atendimento-v2/visao-geral — `{ atual, anterior, agente_atendimento_ativo }` (migration 9136). */
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { agenteDeAtendimentoAtivo, consultarBloco, periodoAnterior } from "@/lib/relatorio-atendimento/consulta";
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

  const [atual, anterior] = await Promise.all([
    consultarBloco(ctx.admin, ctx.orgId, "visao_geral", ctx.filtros, ctx.tz),
    consultarBloco(ctx.admin, ctx.orgId, "visao_geral", periodoAnterior(ctx.filtros), ctx.tz),
  ]);
  if (!atual.ok) return atual.motivo === "indisponivel" ? respostaIndisponivel(ctx) : erroDeConsulta(ctx);
  const agenteAtivo = await agenteDeAtendimentoAtivo(ctx.admin, ctx.orgId);
  // O período anterior é comparação: se só ele falhar, o painel segue sem a variação.
  return ok(
    {
      atual: atual.data,
      anterior: anterior.ok ? anterior.data : null,
      agente_atendimento_ativo: agenteAtivo,
    },
    { requestId: ctx.requestId, meta: metaDoRelatorio(ctx) },
  );
}
