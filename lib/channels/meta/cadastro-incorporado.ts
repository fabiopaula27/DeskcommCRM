/**
 * App ID e config_id da janela oficial da Meta (Embedded Signup) DESTA INSTALAÇÃO.
 *
 * Banco primeiro (`platform_meta_app`, preenchido em Admin › API Oficial), `.env`
 * como piso — a mesma ordem de `lib/channels/meta/app.ts`.
 *
 * Diferença deliberada em relação ao par segredo/token: os dois valores são
 * PÚBLICOS (vão ao browser para o `FB.login`) e INDEPENDENTES, então cada campo
 * cai para o `.env` sozinho. Misturar fontes aqui não fabrica um app que não
 * existe, como faria com o segredo e o verify token.
 *
 * Nunca lança: banco ausente (42P01), erro de leitura ou exceção degradam para o
 * ambiente, e o motivo vai ao log.
 *
 * O memo é invalidado pela MESMA geração de `invalidarAppDaMeta()` — quem grava
 * a config chama só essa função, e este memo guarda a geração em que nasceu.
 */

import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export interface CadastroIncorporadoEmVigor {
  readonly appId: string | null;
  readonly configId: string | null;
}

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** O que o AMBIENTE traz — puro, síncrono, sem banco. Vazio é ausente. */
export function cadastroIncorporadoDoAmbiente(
  source: Record<string, string | undefined> = process.env,
): CadastroIncorporadoEmVigor {
  return {
    appId: texto(source.META_APP_ID) || null,
    configId: texto(source.META_EMBEDDED_SIGNUP_CONFIG_ID) || null,
  };
}

const TTL_MS = 30_000;

declare global {
  var __memoDoCadastroIncorporado:
    | { readonly valor: CadastroIncorporadoEmVigor; readonly expiraEm: number; readonly geracao: number }
    | null
    | undefined;
}

interface LinhaDoCadastro {
  app_id: string | null;
  embedded_signup_config_id: string | null;
}

async function linhaDoBanco(): Promise<LinhaDoCadastro | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_meta_app")
      .select("app_id, embedded_signup_config_id")
      .eq("id", 1)
      // Fora da deduplicação de `fetch` do Next (ver `linhaDoBanco` de app.ts).
      .abortSignal(new AbortController().signal)
      .maybeSingle();
    if (error) {
      logger.info("[meta.cadastro] sem config no banco; vale o .env", { codigo: error.code });
      return null;
    }
    return (data as LinhaDoCadastro | null) ?? null;
  } catch (err) {
    logger.warn("[meta.cadastro] leitura do banco falhou; vale o .env", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** A config em vigor — banco por campo, `.env` como piso. Nunca lança. */
export async function cadastroIncorporado(): Promise<CadastroIncorporadoEmVigor> {
  const geracao = globalThis.__geracaoDoAppDaMeta ?? 0;
  const memo = globalThis.__memoDoCadastroIncorporado;
  if (memo && memo.geracao === geracao && memo.expiraEm > Date.now()) return memo.valor;

  const linha = await linhaDoBanco();
  const ambiente = cadastroIncorporadoDoAmbiente();
  const valor: CadastroIncorporadoEmVigor = {
    appId: texto(linha?.app_id) || ambiente.appId,
    configId: texto(linha?.embedded_signup_config_id) || ambiente.configId,
  };
  // Só memoiza quem não perdeu uma escrita no meio do caminho.
  if ((globalThis.__geracaoDoAppDaMeta ?? 0) === geracao) {
    globalThis.__memoDoCadastroIncorporado = { valor, expiraEm: Date.now() + TTL_MS, geracao };
  }
  return valor;
}
