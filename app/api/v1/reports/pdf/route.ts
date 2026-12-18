/**
 * GET /api/v1/reports/pdf?from&to&abas — o PDF do relatório do período, gerado no
 * servidor (o mesmo arquivo do envio agendado). Piso `manager`, org ativa.
 * `abas` ausente ou `todas` = todas; chave desconhecida ou lista vazia = 422.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { baixarLogoParaPdf } from "@/lib/propostas/logo-para-pdf";
import { lerAbasDaQuery, nomeDoArquivoDoRelatorio } from "@/lib/relatorios/abas";
import { coletarDadosDoPdf } from "@/lib/relatorios/coletar";
import { dadosDaEmpresa, nomeadorPeloAuth } from "@/lib/relatorios/envio-real";
import { diaNoFuso } from "@/lib/relatorios/periodo";
import { gerarPdfDoRelatorio } from "@/lib/relatorios/pdf";
import { carregarDadosDoRastreador } from "@/lib/relatorios/rastreador-carga";
import { createAdminClient } from "@/lib/supabase/admin";

import { lerContexto } from "../_comum";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const ctx = await lerContexto(req, requestId);
  if (!ctx.ok) return ctx.response;
  const abas = lerAbasDaQuery(ctx.busca.get("abas"));
  if (!abas.ok) return fail("validation_failed", abas.mensagem, 422, { requestId });

  try {
    const admin = createAdminClient() as unknown as SupabaseClient;
    const e = await dadosDaEmpresa(admin, ctx.orgId);
    const de = diaNoFuso(ctx.from, ctx.tz);
    const ate = diaNoFuso(new Date(ctx.to.getTime() - 1), ctx.tz);
    // Os números vêm pelo client da SESSÃO (RLS de quem pede), como as abas.
    const dados = await coletarDadosDoPdf(
      ctx.supabase,
      { orgId: ctx.orgId, tz: ctx.tz, from: ctx.from, to: ctx.to, de, ate },
      nomeadorPeloAuth(admin),
      () => carregarDadosDoRastreador(admin, { orgId: ctx.orgId, from: ctx.from, to: ctx.to, tz: ctx.tz }),
      abas.abas,
    );
    // Logo fora do ar ou inválida: o cabeçalho sai com o nome da marca, nunca 500.
    const logo = await baixarLogoParaPdf(e.logoDocumentos ?? e.marca.logoDarkUrl ?? e.marca.logoUrl).catch(() => null);
    const pdf = await gerarPdfDoRelatorio(dados, { empresa: e.empresa, sistema: e.sistema, moeda: e.moeda, logo, geradoEm: new Date(), tz: ctx.tz });
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${nomeDoArquivoDoRelatorio(e.marca.nome, de, ate)}"`,
        "cache-control": "no-store",
        "x-request-id": requestId,
      },
    });
  } catch (e) {
    logger.error("relatorios.pdf_falhou", { requestId, orgId: ctx.orgId, motivo: e instanceof Error ? e.message : String(e) });
    return fail("internal_error", "Não consegui gerar o PDF agora.", 500, { requestId });
  }
}
