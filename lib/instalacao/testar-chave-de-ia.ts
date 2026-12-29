/**
 * Testa uma chave de IA da instalação ANTES de gravá-la: a chamada mais barata
 * que o provedor autentica (listar modelos; na OpenRouter, ler a própria chave,
 * porque a lista de modelos dela é pública e aceitaria qualquer texto).
 *
 * Nunca loga nem devolve a chave. Timeout curto: quem espera é a pessoa na tela.
 */
import type { ProvedorComChaveDePlataforma } from "@/lib/instalacao/chaves-de-ia";

export const TIMEOUT_DO_TESTE_MS = 8_000;

export type ResultadoDoTeste = { ok: true } | { ok: false; motivo: "recusada" | "indisponivel" };

function pedido(provider: ProvedorComChaveDePlataforma, chave: string): { url: string; headers: Record<string, string> } {
  switch (provider) {
    case "openai":
      return { url: "https://api.openai.com/v1/models", headers: { Authorization: `Bearer ${chave}` } };
    case "anthropic":
      return {
        url: "https://api.anthropic.com/v1/models",
        headers: { "x-api-key": chave, "anthropic-version": "2023-06-01" },
      };
    case "openrouter":
      return { url: "https://openrouter.ai/api/v1/key", headers: { Authorization: `Bearer ${chave}` } };
  }
}

export async function testarChaveDeIa(
  provider: ProvedorComChaveDePlataforma,
  chave: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ResultadoDoTeste> {
  const { url, headers } = pedido(provider, chave);
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(TIMEOUT_DO_TESTE_MS),
      cache: "no-store",
    });
    if (res.ok) return { ok: true };
    if (res.status === 401 || res.status === 403) return { ok: false, motivo: "recusada" };
    return { ok: false, motivo: "indisponivel" };
  } catch {
    return { ok: false, motivo: "indisponivel" };
  }
}
