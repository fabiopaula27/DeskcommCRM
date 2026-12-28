/**
 * Leitura do Rastreador de conversões, compartilhada pela rota
 * `/api/v1/reports/rastreador` e pelo PDF. Toda consulta filtra
 * `organization_id` pela org recebida (de fonte confiável, nunca do pedido).
 * Devolve `null` quando uma leitura falha: a rota responde 500, o PDF omite a seção.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  diasDoPeriodo,
  resumirRastreador,
  type CliqueDoPeriodo,
  type ContatoDoPeriodo,
  type DadosDoRastreador,
  type EnvioDoPeriodo,
  type VendaDoPeriodo,
} from "./rastreador";
import { carregarRotulosDoRastreador } from "./rastreador-rotulos";
import { lerContatosDoPeriodo } from "./contatos-do-periodo";

const TETO = 50_000;

export async function carregarDadosDoRastreador(
  supabase: SupabaseClient,
  args: { orgId: string; from: Date; to: Date; tz: string },
): Promise<DadosDoRastreador | null> {
  const de = args.from.toISOString();
  const ate = args.to.toISOString();

  const [rotulos, contatos, vendas, envios, cliquesGoogle, cliquesMeta] = await Promise.all([
    // Rótulo que não carrega degrada para o padrão; não derruba o relatório.
    carregarRotulosDoRastreador(supabase, args.orgId).catch(() => undefined),
    // Paginada: o PostgREST corta em 1000 linhas, e o `.limit` não muda isso.
    lerContatosDoPeriodo(supabase, args.orgId, { from: args.from, to: args.to }).then(
      (data) => ({ data, error: null }),
      (error: unknown) => ({ data: null, error }),
    ),
    supabase
      .from("crm_leads")
      .select("value_cents, contato:contacts(ad_platform:source_metadata->>ad_platform)")
      .eq("organization_id", args.orgId)
      .eq("status", "won")
      .gte("closed_at", de)
      .lte("closed_at", ate)
      .limit(TETO),
    supabase
      .from("ad_conversion_dispatches")
      .select("platform, status, reason, event_name")
      .eq("organization_id", args.orgId)
      .gte("attempted_at", de)
      .lte("attempted_at", ate)
      .limit(TETO),
    supabase
      .from("google_ads_click_refs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", args.orgId)
      .gte("created_at", de)
      .lte("created_at", ate),
    supabase
      .from("meta_ads_click_refs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", args.orgId)
      .gte("created_at", de)
      .lte("created_at", ate),
  ]);

  if (contatos.error ?? vendas.error ?? envios.error ?? cliquesGoogle.error ?? cliquesMeta.error) return null;

  const cliques: CliqueDoPeriodo[] = [
    ...Array.from({ length: cliquesMeta.count ?? 0 }, () => ({ plataforma: "meta_ads" as const })),
    ...Array.from({ length: cliquesGoogle.count ?? 0 }, () => ({ plataforma: "google_ads" as const })),
  ];
  const linhasDeVenda = (vendas.data ?? []) as unknown as {
    value_cents: number | null;
    contato: { ad_platform: string | null } | { ad_platform: string | null }[] | null;
  }[];

  return resumirRastreador(
    {
      contatos: (contatos.data ?? []) as unknown as ContatoDoPeriodo[],
      vendas: linhasDeVenda.map((v): VendaDoPeriodo => {
        const c = Array.isArray(v.contato) ? v.contato[0] : v.contato;
        return { value_cents: v.value_cents, ad_platform: c?.ad_platform ?? null };
      }),
      envios: (envios.data ?? []) as EnvioDoPeriodo[],
      cliques,
    },
    diasDoPeriodo(args.from, args.to, args.tz),
    args.tz,
    rotulos,
  );
}
