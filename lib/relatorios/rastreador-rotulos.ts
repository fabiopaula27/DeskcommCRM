/**
 * Lê os nomes que dão rótulo aos tipos de conversão do Rastreador. Service role
 * (a tabela de regras do Google não tem policy), sempre filtrando `organization_id`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ContextoDeRotulos } from "./rastreador";

export async function carregarRotulosDoRastreador(
  supabase: SupabaseClient,
  orgId: string,
): Promise<ContextoDeRotulos> {
  const [etapas, regras] = await Promise.all([
    supabase.from("crm_stages").select("id, name").eq("organization_id", orgId),
    supabase.from("google_ads_conversion_rules").select("event_name, label").eq("organization_id", orgId),
  ]);
  const ctx: ContextoDeRotulos = { etapas: new Map(), regrasGoogle: new Map() };
  // Falha de leitura degrada para os rótulos padrão: o relatório não cai por isso.
  for (const e of (etapas.data ?? []) as { id: string; name: string }[]) ctx.etapas.set(e.id, e.name);
  for (const r of (regras.data ?? []) as { event_name: string; label: string }[])
    if (!ctx.regrasGoogle.has(r.event_name)) ctx.regrasGoogle.set(r.event_name, r.label);
  return ctx;
}
