/**
 * A faixa de tokens no topo de `/app` (spec 2026-12-28-planos-em-tokens, decisão 7):
 * aos 80% e aos 100% da cota, para admin e manager da empresa. Agente e viewer
 * não veem — não decidem compra de plano.
 *
 * O saldo vem de `fn_saldo_de_tokens_leitura` (não grava nada); como o layout
 * roda a cada navegação, a leitura fica 60 s em memória por empresa. Erro =
 * sem faixa (o que ela diz nunca trava nada) e não entra no cache.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { roleAtLeast } from "@/lib/auth/types";
import { logger } from "@/lib/logger";

import { limiarAtingido, type LimiarDeTokens } from "./avisos-de-tokens";
import { lerSaldoDeTokensSoLeitura, type SaldoDeTokens } from "./tokens";

export type FaixaDeTokens = { limiar: LimiarDeTokens; pct: number; administra: boolean } | null;

export const TTL_DA_FAIXA_MS = 60_000;
const cache = new Map<string, { saldo: SaldoDeTokens; em: number }>();

/** Só para testes: o cache é de processo. */
export function esquecerCacheDaFaixaDeTokens(): void {
  cache.clear();
}

export function faixaDeTokens(saldo: SaldoDeTokens | null, role: string | null | undefined): FaixaDeTokens {
  if (saldo === null || !roleAtLeast(role, "manager")) return null;
  const limiar = limiarAtingido(saldo);
  if (limiar === null || saldo.cota_plano === null || saldo.cota_plano <= 0) return null;
  const pct = Math.min(100, Math.floor((saldo.usado_no_ciclo / saldo.cota_plano) * 100));
  return { limiar, pct, administra: roleAtLeast(role, "admin") };
}

export async function saldoParaAFaixa(admin: SupabaseClient, orgId: string, agora: number = Date.now()): Promise<SaldoDeTokens | null> {
  const guardado = cache.get(orgId);
  if (guardado !== undefined && agora - guardado.em < TTL_DA_FAIXA_MS) return guardado.saldo;
  try {
    const saldo = await lerSaldoDeTokensSoLeitura(admin, orgId);
    cache.set(orgId, { saldo, em: agora });
    return saldo;
  } catch (e) {
    logger.warn("app: saldo de tokens ilegível — sem faixa de tokens", {
      organization_id: orgId,
      erro: e instanceof Error ? e.message.slice(0, 200) : "desconhecido",
    });
    return null;
  }
}
