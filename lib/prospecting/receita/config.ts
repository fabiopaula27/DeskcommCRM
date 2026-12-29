import type { SupabaseClient } from "@supabase/supabase-js";
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { logger } from "@/lib/logger";
import { ReceitaApiError } from "./cliente";

/** Mensagem curta e sem URL/chave: toda a organização lê `last_check_error`. */
export function mensagemDoErroDaReceita(e: unknown): string {
  if (!(e instanceof ReceitaApiError)) return "Não foi possível testar a conexão com o Sistema Receita.";
  switch (e.kind) {
    case "auth":
      return "O Sistema Receita recusou a chave de API.";
    case "forbidden":
      return "A chave de API não tem permissão para consultar empresas.";
    case "rate_limit":
      return "O Sistema Receita está limitando as consultas. Tente de novo em instantes.";
    case "unavailable":
      return "O Sistema Receita não respondeu. Tente de novo em instantes.";
    case "invalid":
      return "O endereço do Sistema Receita é inválido ou a resposta não é a esperada.";
    default:
      return "O Sistema Receita respondeu algo inesperado.";
  }
}

export type EstadoConfigReceita =
  | { estado: "ausente" }
  | { estado: "ilegivel" }
  | { estado: "ok"; baseUrl: string; apiKey: string };

/** Distingue "não configurada" de "há linha, mas a chave não decifra" (cifra trocada, dado corrompido). */
export async function lerEstadoConfigReceita(
  admin: SupabaseClient,
  organizationId: string,
): Promise<EstadoConfigReceita> {
  const { data, error } = await admin
    .from("prospecting_receita_settings")
    .select("base_url, api_key_ciphertext, api_key_iv, api_key_tag")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) return { estado: "ilegivel" };
  if (!data) return { estado: "ausente" };
  try {
    const apiKey = decryptKey({
      ciphertext: byteaToBuffer(data.api_key_ciphertext),
      iv: byteaToBuffer(data.api_key_iv),
      tag: byteaToBuffer(data.api_key_tag),
    });
    return { estado: "ok", baseUrl: data.base_url as string, apiKey };
  } catch {
    return { estado: "ilegivel" };
  }
}

/** Credencial da organização, decifrada. Só server-side; `null` se não configurada ou ilegível. */
export async function lerConfigReceita(
  admin: SupabaseClient,
  organizationId: string,
): Promise<{ baseUrl: string; apiKey: string } | null> {
  const e = await lerEstadoConfigReceita(admin, organizationId);
  return e.estado === "ok" ? { baseUrl: e.baseUrl, apiKey: e.apiKey } : null;
}

/**
 * Guarda o saldo que veio de carona numa resposta da API (nunca consultamos só para isso:
 * a consulta pode gastar crédito). Nunca lança: o saldo não pode derrubar o fluxo principal.
 */
export async function registrarCreditos(
  admin: SupabaseClient,
  organizationId: string,
  creditos: number | undefined,
): Promise<void> {
  if (creditos === undefined) return;
  try {
    const { error } = await admin
      .from("prospecting_receita_settings")
      .update({ creditos_restantes: creditos, creditos_lidos_em: new Date().toISOString() })
      .eq("organization_id", organizationId);
    if (error) logger.warn("prospecting.receita_creditos_nao_gravados", { codigo: error.code });
  } catch {
    logger.warn("prospecting.receita_creditos_nao_gravados", {});
  }
}

export const MENSAGEM_CHAVE_ILEGIVEL = "Não foi possível ler a chave salva. Informe a chave de novo.";
