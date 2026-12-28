/**
 * Planos em tokens de IA (spec 2026-12-28-planos-em-tokens, migration 9138).
 *
 * O saldo é calculado no banco por `fn_saldo_de_tokens` (service_role só);
 * este módulo lê e converte a entrada/saída "em milhões" da tela.
 * Tokens = input + output + cache_read + cache_write das linhas de `llm_calls`
 * com `chave_da_instalacao = true` (BYOK nunca conta).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Idioma } from "@/lib/i18n/idiomas";

export interface SaldoDeTokens {
  /** null = plano sem limite (ou empresa sem assinatura). */
  cota_plano: number | null;
  usado_no_ciclo: number;
  extras_disponiveis: number;
  /** null = ilimitado. */
  restante: number | null;
  inicio_do_ciclo: string | null;
  fim_do_ciclo: string | null;
}

const inteiro = z.union([z.number(), z.string()]).transform((v) => Number(v)).pipe(z.number().finite());

const esquemaSaldo = z.object({
  cota_plano: inteiro.nullable(),
  usado_no_ciclo: inteiro,
  extras_disponiveis: inteiro,
  restante: inteiro.nullable(),
  inicio_do_ciclo: z.string().nullable(),
  fim_do_ciclo: z.string().nullable(),
});

export async function lerSaldoDeTokens(admin: SupabaseClient, orgId: string): Promise<SaldoDeTokens> {
  const { data, error } = await admin.rpc("fn_saldo_de_tokens", { p_org: orgId });
  if (error) throw new Error(`fn_saldo_de_tokens: ${error.message}`);
  return esquemaSaldo.parse(data);
}

/**
 * Mesmo saldo, SEM escrita (`fn_saldo_de_tokens_leitura`): para telas — faixa do topo,
 * barra da Cobrança, painel do dono. Ler para mostrar não grava nem trava ciclo; quem
 * grava é o gate (runModelCall) e a rodada diária, via `lerSaldoDeTokens`.
 */
export async function lerSaldoDeTokensSoLeitura(admin: SupabaseClient, orgId: string): Promise<SaldoDeTokens> {
  const { data, error } = await admin.rpc("fn_saldo_de_tokens_leitura", { p_org: orgId });
  if (error) throw new Error(`fn_saldo_de_tokens_leitura: ${error.message}`);
  return esquemaSaldo.parse(data);
}

/** "3" → 3.000.000; "2,5" → 2.500.000. Vazio, inválido ou ≤ 0 → null (sem limite). */
export function milhoesParaTokens(texto: string): number | null {
  const limpo = texto.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(limpo)) return null;
  const tokens = Math.round(Number(limpo) * 1_000_000);
  return tokens >= 1 ? tokens : null;
}

function decimalPt(n: number): string {
  return String(Math.round(n * 10) / 10).replace(".", ",");
}

/** 1.200.000 → "1,2 mi"; 500.000 → "500 mil"; abaixo de mil, o número. */
export function tokensParaMilhoes(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${decimalPt(n / 1_000_000)} mi`;
  if (Math.abs(n) >= 1_000) return `${decimalPt(n / 1_000)} mil`;
  return String(n);
}

/** "1,2 mi" / "500 mil" no idioma da tela (en: "1.2M" / "500K"; es: "1,2 M" / "500 mil"). */
export function formatarTokens(n: number, idioma: Idioma = "pt-BR"): string {
  const num = (v: number) => new Intl.NumberFormat(idioma, { maximumFractionDigits: 1 }).format(v);
  const en = (idioma as string) === "en";
  if (Math.abs(n) >= 1_000_000) return en ? `${num(n / 1_000_000)}M` : `${num(n / 1_000_000)} ${idioma === "es" ? "M" : "mi"}`;
  if (Math.abs(n) >= 1_000) return en ? `${num(n / 1_000)}K` : `${num(n / 1_000)} mil`;
  return num(n);
}
