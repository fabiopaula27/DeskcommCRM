/**
 * "Enviar ao Google as vendas sem clique, pelo telefone" (conversões otimizadas
 * para leads) — decisão do dono do fork (SOLUTCRM, 2026-12-07).
 *
 * Com a chave ligada, o negócio GANHO de um lead SEM o clique do Google (veio da
 * Meta, direto pelo WhatsApp ou sem origem) também vai ao Google Ads, só com o
 * telefone em hash (SHA-256). O Google casa com quem clicou num anúncio dele e
 * descarta o que não casar. O lead COM `gclid` segue pelo envio normal.
 *
 * Exige no Google Ads "conversões otimizadas para leads" ligadas, e no CRM o
 * "Enviar o telefone do contato criptografado" do Google — sem ele não há o que
 * mandar. Mora em `organizations.settings.conversions.google_by_phone`.
 * ⚠️ AUSENTE É DESLIGADO.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const EVENTO_VENDA_SEM_CLIQUE_GOOGLE = "PurchaseSemCliqueGoogle" as const;

export function vendaSemCliqueNoGoogleLigada(settings: unknown): boolean {
  if (!settings || typeof settings !== "object") return false;
  const conversions = (settings as Record<string, unknown>).conversions;
  if (!conversions || typeof conversions !== "object") return false;
  return (conversions as Record<string, unknown>).google_by_phone === true;
}

export async function lerVendaSemCliqueNoGoogle(
  admin: SupabaseClient,
  organizationId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`leitura da chave falhou: ${error.message}`);
  return vendaSemCliqueNoGoogleLigada((data as { settings?: unknown } | null)?.settings);
}

/** O lead com clique do Google já é do envio normal — aqui não entra. */
export function entraNaVendaSemClique(plataformaDaAtribuicao: unknown): boolean {
  return plataformaDaAtribuicao !== "google_ads";
}
