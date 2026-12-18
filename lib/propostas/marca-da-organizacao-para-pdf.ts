import type { SupabaseClient } from "@supabase/supabase-js";

import { marcaDaOrganizacaoDeSettings } from "@/lib/branding/organizacao";
import { logoDaCamada } from "@/lib/branding/logo";

export interface MarcaDaOrganizacaoParaPdf {
  appName: string | null;
  accentHex: string | null;
  logoUrl: string | null;
  /** Logo dos documentos de Organização (`logo_pdf_url`, senão `logo_url`); vence a da Marca. Ainda não baixada. */
  logoUrlColada: string | null;
}

function urlDeDocumentos(settings: unknown, chave: "logo_url" | "logo_pdf_url"): string | null {
  if (!settings || typeof settings !== "object") return null;
  const doc = (settings as Record<string, unknown>).documentos;
  const url = doc && typeof doc === "object" ? (doc as Record<string, unknown>)[chave] : null;
  return typeof url === "string" && url.trim().length > 0 ? url.trim() : null;
}

/** O logo da empresa (Home e topo) — `settings.documentos.logo_url`, ou null. */
export function logoColadaDe(settings: unknown): string | null {
  return urlDeDocumentos(settings, "logo_url");
}

/** Só o logo exclusivo dos documentos (`settings.documentos.logo_pdf_url`), sem herança. */
export function logoSoDosDocumentosDe(settings: unknown): string | null {
  return urlDeDocumentos(settings, "logo_pdf_url");
}

/** O logo que os PDFs (proposta, contrato, relatório) usam: o dos documentos, senão o da empresa. */
export function logoDosDocumentosDe(settings: unknown): string | null {
  return logoSoDosDocumentosDe(settings) ?? logoColadaDe(settings);
}

/**
 * SÓ a organização — nunca a instalação/revendedor nem o `.env` do produto.
 * Mesma régua do PDF de LGPD (nunca nomeia o operador num documento do
 * controlador, `lib/lgpd/pdf-renderer.tsx`): `marcaDaSaida()`/
 * `resolverMarcaDaOrganizacao()` encadeiam a camada de instalação como
 * fallback por DESIGN (é o comportamento certo para convite/e-mail — "no
 * produto do revendedor quem atende é o cliente dele") e por isso NÃO podem
 * ser usadas aqui. Usa só as peças puras (`marcaDaOrganizacaoDeSettings`,
 * `logoDaCamada`), sem encadear camada nenhuma.
 */
export async function marcaDaOrganizacaoParaPdf(
  db: SupabaseClient,
  organizationId: string,
): Promise<MarcaDaOrganizacaoParaPdf> {
  const { data } = await db.from("organizations").select("settings").eq("id", organizationId).maybeSingle();
  const settings = (data as { settings?: unknown } | null)?.settings;
  const logoUrlColada = logoDosDocumentosDe(settings);
  const marca = marcaDaOrganizacaoDeSettings(settings);
  if (!marca) return { appName: null, accentHex: null, logoUrl: null, logoUrlColada };
  const hex = (marca.accent_hex ?? "").trim();
  return {
    appName: marca.app_name ?? null,
    accentHex: hex.length > 0 ? hex : null,
    logoUrl: logoDaCamada(marca.logo_path, null),
    logoUrlColada,
  };
}
