/**
 * "Enviar para a Meta as vendas de outras origens" — decisão do dono do fork
 * (SOLUTCRM, 2026-12-07).
 *
 * Com a chave ligada, o negócio GANHO de um lead que NÃO veio de anúncio da Meta
 * (veio do Google, direto pelo WhatsApp, ou sem origem) também é reportado à
 * Meta como `Purchase`, casado pelo telefone em hash. O envio normal da origem
 * (o Google, quando houver `gclid`) continua igual: este é um envio A MAIS.
 *
 * A Meta recebe `custom_data.lead_origin` com a origem verdadeira, para quem
 * quiser separar no Gerenciador de Eventos (conversão personalizada). No CRM a
 * venda continua com a origem real.
 *
 * Mora em `organizations.settings.conversions.meta_all_origins`, como
 * `report_via_channel`. ⚠️ AUSENTE É DESLIGADO: o telefone e o valor só saem
 * para a Meta, sem clique, quando a empresa pede.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** O nome do evento no livro-razão — separado de `Purchase` (um registro por lead e evento). */
export const EVENTO_VENDA_DE_OUTRA_ORIGEM = "PurchaseOutraOrigem" as const;

export function vendaDeTodaOrigemLigada(settings: unknown): boolean {
  if (!settings || typeof settings !== "object") return false;
  const conversions = (settings as Record<string, unknown>).conversions;
  if (!conversions || typeof conversions !== "object") return false;
  return (conversions as Record<string, unknown>).meta_all_origins === true;
}

/** Lê a chave. LANÇA quando a leitura falha: quem chama reagenda. */
export async function lerVendaDeTodaOrigem(
  admin: SupabaseClient,
  organizationId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`leitura da chave falhou: ${error.message}`);
  return vendaDeTodaOrigemLigada((data as { settings?: unknown } | null)?.settings);
}

/**
 * A origem que vai em `lead_origin`. `null` quando o lead veio da Meta — esse
 * já é reportado pelo envio normal e NÃO entra aqui (seria a mesma venda duas vezes).
 */
export function origemParaAMeta(adPlatform: unknown): "google_ads" | "outra" | null {
  if (adPlatform === "meta_ads") return null;
  if (adPlatform === "google_ads") return "google_ads";
  return "outra";
}
