/**
 * Chamadas à Graph do Embedded Signup: trocar o `code` por token e registrar o
 * número novo na Cloud API.
 *
 * Mora em `lib/channels/meta/` porque a catraca (`lint:channels`) só permite falar
 * com a Graph dentro da fronteira do canal.
 *
 * Segredos: o `code`, o token, o `client_secret` e o PIN nunca entram em log nem
 * na mensagem devolvida. A troca de `code` leva os parâmetros na query porque é a
 * exigência da Graph (servidor → Meta); por isso a URL nunca é registrada.
 */
import { randomInt } from "node:crypto";

import { appDaMeta } from "./app";
import { cadastroIncorporado } from "./cadastro-incorporado";
import { graphBaseUrl } from "./graph-base";

type Desfecho<T = object> = ({ ok: true } & T) | { ok: false; motivo: string };

interface RespostaDaGraph {
  ok: boolean;
  status: number;
  body: unknown;
}

/** Mesmo critério de `webhook-override.ts`: o detalhe útil vem em `error_data.details`. */
function motivoDoErro(res: RespostaDaGraph): string {
  const b = res.body as { error?: { message?: string; error_data?: { details?: string } } } | null;
  return (
    b?.error?.error_data?.details ??
    b?.error?.message ??
    (res.status === 0 ? "rede indisponível" : `http_${res.status}`)
  );
}

async function chamar(url: string, init?: RequestInit): Promise<RespostaDaGraph> {
  try {
    const res = await fetch(url, init);
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body };
  } catch {
    // Sem a mensagem do erro: o `fetch` pode ecoar a URL, que carrega o code e o secret.
    return { ok: false, status: 0, body: {} };
  }
}

export async function trocarCodePorToken(code: string): Promise<Desfecho<{ token: string }>> {
  const [{ appId }, { appSecret }] = await Promise.all([cadastroIncorporado(), appDaMeta()]);
  if (!appId || !appSecret) {
    return { ok: false, motivo: "App da Meta não configurado nesta instalação" };
  }
  const query = new URLSearchParams({ client_id: appId, client_secret: appSecret, code });
  const res = await chamar(`${graphBaseUrl()}/oauth/access_token?${query.toString()}`);
  const token = (res.body as { access_token?: unknown } | null)?.access_token;
  if (!res.ok || typeof token !== "string" || token === "") {
    return { ok: false, motivo: res.ok ? "A Meta não devolveu o token" : motivoDoErro(res) };
  }
  return { ok: true, token };
}

export async function registrarNumeroNaCloudApi(input: {
  phoneNumberId: string;
  token: string;
  pin: string;
}): Promise<Desfecho> {
  const res = await chamar(`${graphBaseUrl()}/${input.phoneNumberId}/register`, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", pin: input.pin }),
  });
  return res.ok ? { ok: true } : { ok: false, motivo: motivoDoErro(res) };
}

/** PIN de 6 dígitos da verificação em duas etapas, gerado com fonte criptográfica. */
export function gerarPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}
