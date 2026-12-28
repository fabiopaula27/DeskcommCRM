/**
 * Avisos de 80% e 100% dos tokens de IA do plano (spec 2026-12-28-planos-em-tokens,
 * decisão 7): um por (empresa, ciclo, limiar), na Central, no idioma da empresa.
 *
 * Dois produtores, um só dono do "já avisei?": o gate (`aoEsgotarTokens`, a
 * cada recusa) e a rodada diária da cobrança (80%). A deduplicação mora no banco
 * (`fn_cobranca_avisar_tokens`, trava por org) — aqui ninguém lembra de nada.
 * Nada aqui lança para o chamador: aviso é informação, nunca trava o atendimento.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { traduzir } from "@/lib/i18n/dicionario";
import { normalizarIdioma, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { ehOperante } from "@/lib/organizacao/operante";

import { formatarTokens, lerSaldoDeTokens, type SaldoDeTokens } from "./tokens";

export type LimiarDeTokens = 80 | 100;

const PAGE_SIZE = 1000;
const LOTE_DE_EMPRESAS = 200;

/** O limiar mais alto que o saldo já cruzou. 100% = nada restante (cota e extras); 80% = uso ≥ 80% da cota. */
export function limiarAtingido(s: SaldoDeTokens): LimiarDeTokens | null {
  if (s.cota_plano === null || s.restante === null || s.cota_plano <= 0) return null;
  if (s.restante <= 0) return 100;
  return s.usado_no_ciclo >= s.cota_plano * 0.8 ? 80 : null;
}

export function textoDoAviso(limiar: LimiarDeTokens, s: SaldoDeTokens, idioma: Idioma): { titulo: string; corpo: string } {
  const t = (texto: string) => traduzir(texto, idioma);
  const cota = formatarTokens(s.cota_plano ?? 0, idioma);
  if (limiar === 80) {
    return {
      titulo: t("Os tokens de IA do plano chegaram a 80%"),
      corpo: t(
        "Neste ciclo a empresa já usou {usado} de {cota} tokens de IA do plano. Ao esgotar, a IA para de responder e as conversas passam para a equipe. Compre mais tokens em Plano e cobrança.",
      )
        .replace("{usado}", formatarTokens(s.usado_no_ciclo, idioma))
        .replace("{cota}", cota),
    };
  }
  return {
    titulo: t("Os tokens de IA do plano acabaram"),
    corpo: t(
      "Os {cota} tokens de IA do plano neste ciclo acabaram e não há tokens extras. A IA não responde até o ciclo renovar ou até você comprar mais tokens em Plano e cobrança; as conversas passam para a equipe.",
    ).replace("{cota}", cota),
  };
}

/** true = este chamador gravou o aviso; false = já existia no ciclo, ou não havia como gravar. */
export async function avisarTokens(
  admin: SupabaseClient,
  orgId: string,
  limiar: LimiarDeTokens,
  saldo: SaldoDeTokens,
  idioma: Idioma,
): Promise<boolean> {
  if (saldo.inicio_do_ciclo === null) return false;
  const { titulo, corpo } = textoDoAviso(limiar, saldo, idioma);
  try {
    const { data, error } = await admin.rpc("fn_cobranca_avisar_tokens", {
      p_org: orgId,
      p_limiar: limiar,
      p_inicio_do_ciclo: saldo.inicio_do_ciclo,
      p_titulo: titulo,
      p_corpo: corpo,
    });
    if (error) {
      logger.warn("cobranca.aviso_de_tokens_nao_registrado", { organization_id: orgId, limiar, codigo: error.code ?? null });
      return false;
    }
    return data === true;
  } catch (e) {
    logger.warn("cobranca.aviso_de_tokens_nao_registrado", { organization_id: orgId, limiar, erro: e instanceof Error ? e.message.slice(0, 200) : "desconhecido" });
    return false;
  }
}

/** A conferência diária (ao lado de `avisarTetoDeIa`): quem tem cota de tokens e já cruzou um limiar. */
export async function avisarTokensDaRodada(admin: SupabaseClient): Promise<number> {
  const { data: planos, error } = await admin.from("cobranca_planos").select("id, tokens_ia_mes").not("tokens_ia_mes", "is", null);
  if (error) throw new Error(`cobranca: planos ilegíveis (${error.code ?? "sem_codigo"})`);
  const comCota = ((planos ?? []) as Array<{ id: string; tokens_ia_mes: number | null }>).filter((p) => typeof p.tokens_ia_mes === "number");
  if (comCota.length === 0) return 0;

  const assinaturas: Array<{ organization_id: string }> = [];
  let inicio = 0;
  for (let pagina = 0; pagina < 100; pagina++) {
    const { data: lote, error: erroDoLote } = await admin
      .from("cobranca_assinaturas")
      .select("organization_id")
      .in("plano_id", comCota.map((p) => p.id))
      .order("organization_id", { ascending: true })
      .range(inicio, inicio + PAGE_SIZE - 1);
    if (erroDoLote) throw new Error(`cobranca: assinaturas com tokens ilegíveis (${erroDoLote.code ?? "sem_codigo"})`);
    const linhas = (lote ?? []) as Array<{ organization_id: string }>;
    if (linhas.length === 0) break;
    assinaturas.push(...linhas);
    inicio += linhas.length;
    if (linhas.length < PAGE_SIZE) break;
  }
  if (assinaturas.length === 0) return 0;

  const ids = assinaturas.map((l) => l.organization_id);
  const idiomaDe = new Map<string, Idioma>();
  for (let i = 0; i < ids.length; i += LOTE_DE_EMPRESAS) {
    const { data: lote, error: erroDasOrgs } = await admin
      .from("organizations")
      .select("id, status, locale")
      .in("id", ids.slice(i, i + LOTE_DE_EMPRESAS));
    if (erroDasOrgs) throw new Error(`cobranca: empresas ilegíveis (${erroDasOrgs.code ?? "sem_codigo"})`);
    for (const o of (lote ?? []) as Array<{ id: string; status: string; locale: string | null }>) {
      if (ehOperante(o.status)) idiomaDe.set(o.id, normalizarIdioma(o.locale));
    }
  }

  let avisos = 0;
  for (const org of ids) {
    const idioma = idiomaDe.get(org);
    if (idioma === undefined) continue;
    let saldo: SaldoDeTokens;
    try {
      saldo = await lerSaldoDeTokens(admin, org);
    } catch (e) {
      logger.warn("cobranca.saldo_de_tokens_ilegivel", { organization_id: org, erro: e instanceof Error ? e.message.slice(0, 200) : "desconhecido" });
      continue;
    }
    const limiar = limiarAtingido(saldo);
    if (limiar === null) continue;
    if (await avisarTokens(admin, org, limiar, saldo, idioma)) avisos += 1;
  }
  return avisos;
}
