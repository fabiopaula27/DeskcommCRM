import type { NextResponse } from "next/server";
import { fail } from "@/lib/api/wrappers";
import { ReceitaApiError } from "@/lib/prospecting/receita/cliente";
import { lerEstadoConfigReceita, MENSAGEM_CHAVE_ILEGIVEL, mensagemDoErroDaReceita } from "@/lib/prospecting/receita/config";
import { createAdminClient } from "@/lib/supabase/admin";

export const headers = { "Cache-Control": "no-store" };

/** A credencial da organização ou a resposta 409 pronta (ausente / ilegível). */
export type Credencial =
  | { ok: true; cfg: { baseUrl: string; apiKey: string } }
  | { ok: false; falha: NextResponse };

export async function credencialOuFalha(org: string, requestId: string): Promise<Credencial> {
  const e = await lerEstadoConfigReceita(createAdminClient(), org);
  if (e.estado === "ausente")
    return {
      ok: false,
      falha: fail(
        "receita_nao_configurada",
        "Configure a integração com o Sistema Receita antes de buscar empresas.",
        409,
        { requestId, headers },
      ),
    };
  if (e.estado === "ilegivel")
    return { ok: false, falha: fail("receita_chave_ilegivel", MENSAGEM_CHAVE_ILEGIVEL, 409, { requestId, headers }) };
  return { ok: true, cfg: { baseUrl: e.baseUrl, apiKey: e.apiKey } };
}

/** Mesma régua da configuração: chave recusada, filtros/URL inválidos, indisponível. */
export function falhaDaReceita(e: unknown, requestId: string) {
  const kind = e instanceof ReceitaApiError ? e.kind : "invalid";
  const codigo =
    kind === "auth" ? "receita_auth" : kind === "invalid" ? "receita_invalida" : "receita_indisponivel";
  return fail(codigo, mensagemDoErroDaReceita(e), 422, { requestId, headers });
}
