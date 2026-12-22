/** Saída estruturada da IA e seu saneamento (puro; nunca lança por conteúdo da IA). */
import { z } from "zod";
import { CRITERIOS, PERFIS, type ConfigDeAvaliacao, type Perfil } from "./config";
import { arredondar2, classificar, notaDoPerfil, type Classificacao } from "./nota";

/** Valida item a item: um item torto some, o resto da lista fica. */
function listaTolerante<T extends z.ZodType>(item: T) {
  return z.unknown().optional().transform((v): z.output<T>[] => {
    if (!Array.isArray(v)) return [];
    return v.flatMap((i) => {
      const r = item.safeParse(i);
      return r.success ? [r.data as z.output<T>] : [];
    });
  });
}

/** Notas: null/""/não numérico são puladas (nunca viram 0). */
const notasTolerantes = z
  .unknown()
  .optional()
  .transform((v): Record<string, number> => {
    const out: Record<string, number> = {};
    if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
    for (const [k, x] of Object.entries(v)) {
      if (x === null || x === undefined || x === "" || typeof x === "boolean") continue;
      const n = Number(x);
      if (Number.isFinite(n)) out[k] = n;
    }
    return out;
  });

const textos = listaTolerante(z.string());

/** Tolerante de propósito: o que a IA erra vira vazio/neutro, nunca derruba a avaliação inteira. */
export const saidaDaIaSchema = z.object({
  tipo_atendimento: z.string().catch(""),
  perfis: listaTolerante(z.object({ perfil: z.string(), notas: notasTolerantes })),
  pontos_positivos: textos,
  pontos_negativos: textos,
  evidencias: listaTolerante(
    z.object({ mensagem_id: z.string(), trecho: z.string().catch(""), criterio: z.string().catch(""), natureza: z.string().catch("") }),
  ),
  falhas: listaTolerante(
    z.object({ tipo: z.string().catch(""), descricao: z.string().catch(""), mensagem_id: z.string().optional().catch(undefined) }),
  ),
  recomendacoes: textos,
  confianca: z.coerce.number().catch(0),
});

export type SaidaDaIa = z.infer<typeof saidaDaIaSchema>;

export type EvidenciaSanada = { mensagem_id: string; trecho: string; criterio: string; natureza: "fato" | "interpretacao" };
export type FalhaSanada = { tipo: string; descricao: string; mensagem_id?: string };

export type AvaliacaoCalculada = {
  tipo_atendimento: string;
  notas_por_perfil: Partial<Record<Perfil, { notas: Record<string, number>; nota: number }>>;
  nota_geral: number;
  classificacao: Classificacao;
  pontos_positivos: string[];
  pontos_negativos: string[];
  evidencias: EvidenciaSanada[];
  falhas: FalhaSanada[];
  recomendacoes: string[];
  confianca: number;
};

const MAX_ITENS = 10;
const MAX_TEXTO = 500;

const cortar = (s: string) => s.slice(0, MAX_TEXTO);
const lista = (xs: string[]) =>
  xs.map((x) => x.trim()).filter((x) => x.length > 0).slice(0, MAX_ITENS).map(cortar);
const clamp = (n: number, min: number, max: number) => (Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min);

export function sanearSaida(saida: SaidaDaIa, idsDaConversa: Set<string>, config: ConfigDeAvaliacao): AvaliacaoCalculada {
  const notas_por_perfil: AvaliacaoCalculada["notas_por_perfil"] = {};
  for (const entrada of saida.perfis) {
    if (!(PERFIS as readonly string[]).includes(entrada.perfil)) continue;
    const perfil = entrada.perfil as Perfil;
    if (!config.perfis.includes(perfil) || notas_por_perfil[perfil]) continue;
    const conhecidos = new Set(CRITERIOS[perfil].map((c) => c.chave));
    const notas: Record<string, number> = {};
    for (const [chave, valor] of Object.entries(entrada.notas)) {
      if (!conhecidos.has(chave)) continue;
      if (!Number.isFinite(valor)) continue;
      notas[chave] = clamp(valor, 0, 10);
    }
    notas_por_perfil[perfil] = { notas, nota: notaDoPerfil(notas, config.pesos[perfil]) };
  }

  const sobreviventes = Object.values(notas_por_perfil);
  const nota_geral = sobreviventes.length
    ? arredondar2(sobreviventes.reduce((a, p) => a + p.nota, 0) / sobreviventes.length)
    : 0;

  return {
    tipo_atendimento: cortar(saida.tipo_atendimento),
    notas_por_perfil,
    nota_geral,
    classificacao: classificar(nota_geral),
    pontos_positivos: lista(saida.pontos_positivos),
    pontos_negativos: lista(saida.pontos_negativos),
    evidencias: saida.evidencias
      .filter((e) => idsDaConversa.has(e.mensagem_id))
      .slice(0, MAX_ITENS)
      .map((e) => ({
        mensagem_id: e.mensagem_id,
        trecho: cortar(e.trecho),
        criterio: cortar(e.criterio),
        natureza: e.natureza === "fato" ? ("fato" as const) : ("interpretacao" as const),
      })),
    falhas: saida.falhas
      .filter((f) => f.mensagem_id === undefined || idsDaConversa.has(f.mensagem_id))
      .slice(0, MAX_ITENS)
      .map((f) => ({ ...f, tipo: cortar(f.tipo), descricao: cortar(f.descricao) })),
    recomendacoes: lista(saida.recomendacoes),
    confianca: clamp(saida.confianca, 0, 1),
  };
}

/** Entrada crua da IA: nunca lança; lixo total vira resultado vazio (0, crítico). */
export function sanearBruto(bruto: unknown, idsDaConversa: Set<string>, config: ConfigDeAvaliacao): AvaliacaoCalculada {
  const r = saidaDaIaSchema.safeParse(bruto);
  const saida = r.success ? r.data : saidaDaIaSchema.parse({});
  return sanearSaida(saida, idsDaConversa, config);
}
