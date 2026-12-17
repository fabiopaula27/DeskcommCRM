/**
 * GET /api/v1/reports/rastreador — aba Rastreador de conversões.
 * Lê com service role SEMPRE filtrando `organization_id` da org ativa (vinda de
 * `lerContexto`, nunca do pedido) e soma em `lib/relatorios/rastreador.ts`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import {
  diasDoPeriodo,
  resumirRastreador,
  type CliqueDoPeriodo,
  type ContatoDoPeriodo,
  type EnvioDoPeriodo,
  type VendaDoPeriodo,
} from "@/lib/relatorios/rastreador";
import { carregarRotulosDoRastreador } from "@/lib/relatorios/rastreador-rotulos";
import { createAdminClient } from "@/lib/supabase/admin";

import { lerContexto } from "../_comum";

export const dynamic = "force-dynamic";

const TETO = 50_000;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const ctx = await lerContexto(req, requestId);
  if (!ctx.ok) return ctx.response;

  const admin = createAdminClient();
  const de = ctx.from.toISOString();
  const ate = ctx.to.toISOString();

  const [rotulos, contatos, vendas, envios, cliquesGoogle, cliquesMeta] = await Promise.all([
    carregarRotulosDoRastreador(admin, ctx.orgId),
    admin
      .from("contacts")
      .select("created_at, ad_platform:source_metadata->>ad_platform")
      .eq("organization_id", ctx.orgId)
      .gte("created_at", de)
      .lte("created_at", ate)
      .limit(TETO),
    admin
      .from("crm_leads")
      .select("value_cents, contato:contacts(ad_platform:source_metadata->>ad_platform)")
      .eq("organization_id", ctx.orgId)
      .eq("status", "won")
      .gte("closed_at", de)
      .lte("closed_at", ate)
      .limit(TETO),
    admin
      .from("ad_conversion_dispatches")
      .select("platform, status, reason, event_name")
      .eq("organization_id", ctx.orgId)
      .gte("attempted_at", de)
      .lte("attempted_at", ate)
      .limit(TETO),
    admin
      .from("google_ads_click_refs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", ctx.orgId)
      .gte("created_at", de)
      .lte("created_at", ate),
    admin
      .from("meta_ads_click_refs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", ctx.orgId)
      .gte("created_at", de)
      .lte("created_at", ate),
  ]);

  const erro = contatos.error ?? vendas.error ?? envios.error ?? cliquesGoogle.error ?? cliquesMeta.error;
  if (erro) return fail("internal_error", "Não consegui montar o relatório agora.", 500, { requestId });

  const cliques: CliqueDoPeriodo[] = [
    ...Array.from({ length: cliquesMeta.count ?? 0 }, () => ({ plataforma: "meta_ads" as const })),
    ...Array.from({ length: cliquesGoogle.count ?? 0 }, () => ({ plataforma: "google_ads" as const })),
  ];
  const linhasDeVenda = (vendas.data ?? []) as unknown as {
    value_cents: number | null;
    contato: { ad_platform: string | null } | { ad_platform: string | null }[] | null;
  }[];

  const dados = resumirRastreador(
    {
      contatos: (contatos.data ?? []) as unknown as ContatoDoPeriodo[],
      vendas: linhasDeVenda.map((v): VendaDoPeriodo => {
        const c = Array.isArray(v.contato) ? v.contato[0] : v.contato;
        return { value_cents: v.value_cents, ad_platform: c?.ad_platform ?? null };
      }),
      envios: (envios.data ?? []) as EnvioDoPeriodo[],
      cliques,
    },
    diasDoPeriodo(ctx.from, ctx.to, ctx.tz),
    ctx.tz,
    rotulos,
  );

  return ok(dados, { requestId });
}
