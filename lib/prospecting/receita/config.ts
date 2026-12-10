import type { SupabaseClient } from "@supabase/supabase-js";
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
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

/** Credencial da organização, decifrada. Só server-side; `null` se não configurada ou ilegível. */
export async function lerConfigReceita(
  admin: SupabaseClient,
  organizationId: string,
): Promise<{ baseUrl: string; apiKey: string } | null> {
  const { data, error } = await admin
    .from("prospecting_receita_settings")
    .select("base_url, api_key_ciphertext, api_key_iv, api_key_tag")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error || !data) return null;
  try {
    const apiKey = decryptKey({
      ciphertext: byteaToBuffer(data.api_key_ciphertext),
      iv: byteaToBuffer(data.api_key_iv),
      tag: byteaToBuffer(data.api_key_tag),
    });
    return { baseUrl: data.base_url as string, apiKey };
  } catch {
    return null;
  }
}
