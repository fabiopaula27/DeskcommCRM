/**
 * GET /api/v1/reports/atendimento-v2/pdf?from&to&canal&user_id&setor_id&abas
 * — o PDF do Relatório de atendimento, gerado no servidor. manager+, org da sessão.
 * `abas` ausente ou `todas` = todas; vazia, desconhecida ou `todas` combinada = 422.
 * Leitura: sem audit nem rate limit (igual a /api/v1/reports/pdf). Nunca chama IA.
 */
import type { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { baixarLogoParaPdf } from "@/lib/propostas/logo-para-pdf";
import { lerAbasDoAtendimento, nomeDoArquivoDoAtendimento } from "@/lib/relatorio-atendimento/abas-do-pdf";
import { coletarDadosDoPdfAtendimento, gerarPdfDoAtendimento } from "@/lib/relatorio-atendimento/pdf";
import { lerContextoV2 } from "@/lib/relatorio-atendimento/rota";
import { dadosDaEmpresa } from "@/lib/relatorios/envio-real";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest): Promise<Response> {
  const lido = await lerContextoV2(req);
  if (!lido.ok) return lido.response;
  const { ctx } = lido;
  const abas = lerAbasDoAtendimento(req.nextUrl.searchParams.get("abas"));
  if (!abas.ok) return fail("validation_failed", abas.mensagem, 422, { requestId: ctx.requestId });

  try {
    const e = await dadosDaEmpresa(ctx.admin, ctx.orgId);
    const dados = await coletarDadosDoPdfAtendimento(ctx, abas.abas);
    // Logo fora do ar ou inválida: o cabeçalho sai com o nome da empresa, nunca 500.
    const logo = await baixarLogoParaPdf(e.logoDocumentos ?? e.marca.logoDarkUrl ?? e.marca.logoUrl).catch(() => null);
    const pdf = await gerarPdfDoAtendimento(dados, { empresa: e.empresa, logo, geradoEm: new Date(), tz: ctx.tz });
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${nomeDoArquivoDoAtendimento(dados.periodo.de, dados.periodo.ate)}"`,
        "cache-control": "no-store",
        "x-request-id": ctx.requestId,
      },
    });
  } catch (err) {
    logger.error("relatorio_atendimento.pdf_falhou", {
      requestId: ctx.requestId,
      orgId: ctx.orgId,
      motivo: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "Não consegui gerar o PDF agora.", 500, { requestId: ctx.requestId });
  }
}
