/**
 * A chave de IA DA INSTALAÇÃO, por provedor — o único lugar que responde
 * "esta instalação tem chave para o provedor X, e qual é".
 *
 * Duas fontes, nesta precedência:
 *   1. a chave cadastrada pela tela (admin › Cobrança › IA), cifrada em
 *      `public.platform_ai_keys` (migration 9140);
 *   2. a variável de ambiente (`ANTHROPIC_API_KEY`/`OPENAI_API_KEY`/
 *      `OPENROUTER_API_KEY`) — continua valendo, e é o piso quando o banco
 *      falha.
 *
 * Nunca lança: ler ou decifrar que falha cai na env e deixa um aviso no log
 * (sem a chave). Um throw aqui derrubaria o turno de todo agente.
 *
 * Cache por processo de 60 s, compartilhado pelas leituras. Salvar/remover pela
 * tela chama `invalidarChavesDaInstalacao()` no processo do app; o worker pega a
 * troca em até 60 s.
 *
 * Variante síncrona (`chaveDaInstalacaoSync`): para os chamadores que não podem
 * esperar (ex.: `resolveLanguageModel`). Devolve a chave da tela que o cache já
 * conhece — mesmo vencido — e senão a env, e dispara a releitura em segundo
 * plano quando o cache está vazio ou vencido. Na primeira chamada de um processo
 * frio ela vê só a env; da segunda em diante, a da tela.
 */
import { lerAmbiente, type AmbienteDaInstalacao, type FonteDeAmbiente } from "@/lib/instalacao/ambiente";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export const PROVEDORES_COM_CHAVE_DE_PLATAFORMA = ["anthropic", "openai", "openrouter"] as const;
export type ProvedorComChaveDePlataforma = (typeof PROVEDORES_COM_CHAVE_DE_PLATAFORMA)[number];

/** O nome da variável de ambiente de cada provedor. O Google não tem chave de plataforma. */
export const VARIAVEL_DA_CHAVE_DE_IA: Record<ProvedorComChaveDePlataforma, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

/** Qualquer mapa de env — `process.env`, o `env` validado do app ou do worker. */
export type FonteDeChaves = Readonly<Record<string, unknown>>;

export const VALIDADE_DO_CACHE_MS = 60_000;

interface ChaveDaTela {
  chave: string | null; // null = linha existe mas não decifrou
  ultimos4: string;
}

interface Retrato {
  em: number;
  daTela: Partial<Record<ProvedorComChaveDePlataforma, ChaveDaTela>>;
}

let retrato: Retrato | null = null;
let emVoo: Promise<Retrato> | null = null;
let geracao = 0;

export function ehProvedorComChaveDePlataforma(p: string): p is ProvedorComChaveDePlataforma {
  return (PROVEDORES_COM_CHAVE_DE_PLATAFORMA as readonly string[]).includes(p);
}

function daEnv(provider: ProvedorComChaveDePlataforma, fonte: FonteDeChaves): string | null {
  const bruto = fonte[VARIAVEL_DA_CHAVE_DE_IA[provider]];
  const v = typeof bruto === "string" ? bruto.trim() : "";
  return v === "" ? null : v;
}

async function lerDoBanco(): Promise<Retrato["daTela"]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("platform_ai_keys")
    .select("provider, api_key_encrypted, ultimos4");
  if (error) throw new Error(error.message);
  const daTela: Retrato["daTela"] = {};
  for (const linha of (data ?? []) as Array<{
    provider: string;
    api_key_encrypted: string;
    ultimos4: string;
  }>) {
    if (!ehProvedorComChaveDePlataforma(linha.provider)) continue;
    let chave: string | null = null;
    try {
      chave = (await decryptWebhookSecret(admin, linha.api_key_encrypted)) || null;
    } catch {
      chave = null;
    }
    if (chave === null) {
      logger.warn("[chaves-de-ia] chave da tela não decifrou — usando a variável de ambiente", {
        provider: linha.provider,
      });
    }
    daTela[linha.provider] = { chave, ultimos4: linha.ultimos4 };
  }
  return daTela;
}

function recarregar(): Promise<Retrato> {
  if (emVoo) return emVoo;
  const minhaGeracao = geracao;
  const p = (async (): Promise<Retrato> => {
    let daTela: Retrato["daTela"] = {};
    try {
      daTela = await lerDoBanco();
    } catch (e) {
      logger.warn("[chaves-de-ia] leitura das chaves da tela falhou — usando a variável de ambiente", {
        error: e instanceof Error ? e.message : "desconhecido",
      });
      // Mantém o que já se sabia: uma falha passageira não apaga a chave da tela.
      daTela = retrato?.daTela ?? {};
    }
    const novo = { em: Date.now(), daTela };
    if (minhaGeracao === geracao) retrato = novo;
    return novo;
  })();
  emVoo = p;
  void p.finally(() => {
    if (emVoo === p) emVoo = null;
  });
  return p;
}

function vencido(r: Retrato | null): boolean {
  return r === null || Date.now() - r.em >= VALIDADE_DO_CACHE_MS;
}

async function retratoAtual(): Promise<Retrato> {
  try {
    if (!vencido(retrato)) return retrato as Retrato;
    return await recarregar();
  } catch {
    return { em: Date.now(), daTela: {} };
  }
}

/** Esquece o cache deste processo — chamado por quem salva ou remove pela tela. */
export function invalidarChavesDaInstalacao(): void {
  geracao += 1;
  retrato = null;
  emVoo = null;
}

/** A chave da instalação para o provedor: tela > env. `null` = não há. Nunca lança. */
export async function chaveDaInstalacao(
  provider: string,
  fonte: FonteDeChaves = process.env,
): Promise<string | null> {
  if (!ehProvedorComChaveDePlataforma(provider)) return null;
  const r = await retratoAtual();
  return r.daTela[provider]?.chave ?? daEnv(provider, fonte);
}

/** Variante síncrona — ver o cabeçalho. Nunca lança nem espera rede. */
export function chaveDaInstalacaoSync(
  provider: string,
  fonte: FonteDeChaves = process.env,
): string | null {
  if (!ehProvedorComChaveDePlataforma(provider)) return null;
  if (vencido(retrato)) void recarregar().catch(() => undefined);
  return retrato?.daTela[provider]?.chave ?? daEnv(provider, fonte);
}

/** As três chaves da instalação de uma vez (para montar `LlmEdgeConfig`). */
export async function chavesDaInstalacao(
  fonte: FonteDeChaves = process.env,
): Promise<Record<ProvedorComChaveDePlataforma, string | null>> {
  const r = await retratoAtual();
  const out = {} as Record<ProvedorComChaveDePlataforma, string | null>;
  for (const p of PROVEDORES_COM_CHAVE_DE_PLATAFORMA) {
    out[p] = r.daTela[p]?.chave ?? daEnv(p, fonte);
  }
  return out;
}

/** Por provedor: a instalação tem chave (tela OU env)? */
export async function provedoresComChaveDaInstalacao(
  fonte: FonteDeChaves = process.env,
): Promise<Record<ProvedorComChaveDePlataforma, boolean>> {
  const c = await chavesDaInstalacao(fonte);
  return {
    anthropic: c.anthropic !== null,
    openai: c.openai !== null,
    openrouter: c.openrouter !== null,
  };
}

export interface ResumoDaChaveDeIa {
  provider: ProvedorComChaveDePlataforma;
  /** Há chave cadastrada pela tela. */
  naTela: boolean;
  /** Os 4 últimos caracteres da chave da tela — o único pedaço que sai do servidor. */
  ultimos4: string | null;
  /** Há variável de ambiente para o provedor. */
  noServidor: boolean;
  /** Há chave salva pela tela, mas ela não decifrou — não está em uso. */
  ilegivel: boolean;
}

/** O que a tela pode mostrar: nunca a chave, só os 4 últimos e a origem. */
export async function resumoDasChavesDaInstalacao(
  fonte: FonteDeChaves = process.env,
): Promise<ResumoDaChaveDeIa[]> {
  const r = await retratoAtual();
  return PROVEDORES_COM_CHAVE_DE_PLATAFORMA.map((provider) => {
    const t = r.daTela[provider];
    return {
      provider,
      naTela: t !== undefined,
      ultimos4: t?.ultimos4 ?? null,
      noServidor: daEnv(provider, fonte) !== null,
      ilegivel: t !== undefined && t.chave === null,
    };
  });
}

/**
 * `lerAmbiente()` com `chavesDeProvedor` respondendo "a instalação tem chave
 * para o provedor?" — tela OU env. Use esta em tudo que DECIDE se há chave (aba
 * IA, seletor de credencial, bloqueio de publicação); `lerAmbiente` puro fica
 * para o diagnóstico que é sobre o próprio `.env`.
 */
export async function lerAmbienteDaInstalacao(
  fonte: FonteDeAmbiente = process.env,
): Promise<AmbienteDaInstalacao> {
  const base = lerAmbiente(fonte);
  const comChave = await provedoresComChaveDaInstalacao(fonte);
  const chavesDeProvedor = { ...base.chavesDeProvedor };
  for (const p of PROVEDORES_COM_CHAVE_DE_PLATAFORMA) {
    chavesDeProvedor[p] = chavesDeProvedor[p] === true || comChave[p];
  }
  return { ...base, chavesDeProvedor };
}
