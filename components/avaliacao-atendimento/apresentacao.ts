import type { Classificacao } from "@/lib/avaliacao-atendimento/nota";

export type Traduzir = (s: string) => string;

/** Rótulos literais — `t()` com literal, para o guarda de i18n enxergar cada um. */
export function rotuloDaClassificacao(c: Classificacao | null, t: Traduzir): string {
  switch (c) {
    case "excelente":
      return t("Excelente");
    case "muito_bom":
      return t("Muito bom");
    case "bom":
      return t("Bom");
    case "precisa_melhorar":
      return t("Precisa melhorar");
    case "critico":
      return t("Crítico");
    default:
      return t("Sem classificação");
  }
}

/** Verde ≥80, amarelo 60–79, vermelho <60. */
export function classesDaNota(nota: number | null): { texto: string; barra: string } {
  if (nota === null) return { texto: "text-muted-foreground", barra: "bg-muted-foreground" };
  if (nota >= 80) return { texto: "text-emerald-600", barra: "bg-emerald-500" };
  if (nota >= 60) return { texto: "text-amber-600", barra: "bg-amber-500" };
  return { texto: "text-red-600", barra: "bg-red-500" };
}

export function formatarDuracao(segundos: number | null | undefined, t: Traduzir): string {
  if (segundos === null || segundos === undefined) return "—";
  if (segundos < 60) return `${Math.round(segundos)} ${t("s")}`;
  const min = Math.round(segundos / 60);
  if (min < 60) return `${min} ${t("min")}`;
  const h = Math.floor(min / 60);
  const resto = min % 60;
  return resto ? `${h} ${t("h")} ${resto} ${t("min")}` : `${h} ${t("h")}`;
}

export function formatarNota(n: number | null): string {
  if (n === null) return "—";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export type EvidenciaDaAvaliacao = { mensagem_id: string; trecho: string; criterio: string; natureza: string };
export type FalhaDaAvaliacao = { tipo: string; descricao: string; mensagem_id?: string };

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** O JSON vem do banco: filtra o que não tem a forma esperada em vez de quebrar a tela. */
export function evidenciasDe(lista: unknown[]): EvidenciaDaAvaliacao[] {
  const out: EvidenciaDaAvaliacao[] = [];
  for (const e of lista) {
    const o = e as Record<string, unknown> | null;
    const trecho = texto(o?.trecho);
    if (!o || !trecho) continue;
    out.push({
      mensagem_id: texto(o.mensagem_id) ?? "",
      trecho,
      criterio: texto(o.criterio) ?? "",
      natureza: texto(o.natureza) ?? "",
    });
  }
  return out;
}

export function falhasDe(lista: unknown[]): FalhaDaAvaliacao[] {
  const out: FalhaDaAvaliacao[] = [];
  for (const f of lista) {
    const o = f as Record<string, unknown> | null;
    const descricao = texto(o?.descricao);
    if (!o || !descricao) continue;
    out.push({ tipo: texto(o.tipo) ?? "", descricao, mensagem_id: texto(o.mensagem_id) ?? undefined });
  }
  return out;
}

export function textosDe(lista: unknown[]): string[] {
  return lista.flatMap((v) => {
    const s = texto(v);
    return s ? [s] : [];
  });
}

/** Notas por critério de todos os perfis aplicados (0–10), na ordem em que vieram. */
export function notasPorCriterio(por_perfil: Record<string, Record<string, number>> | undefined): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  for (const criterios of Object.values(por_perfil ?? {})) {
    for (const [chave, nota] of Object.entries(criterios)) {
      if (typeof nota === "number") out.push([chave, nota]);
    }
  }
  return out;
}
