/** Saída estruturada da IA e seu saneamento (puro; nunca lança por conteúdo da IA). */
import { z } from "zod";
import { CRITERIOS, PERFIS, type ConfigDeAvaliacao, type Perfil } from "./config";
import { arredondar2, classificar, notaDoPerfil, type Classificacao } from "./nota";

export const saidaDaIaSchema = z.object({
  tipo_atendimento: z.string(),
  perfis: z.array(z.object({ perfil: z.enum(PERFIS), notas: z.record(z.string(), z.number()) })),
  pontos_positivos: z.array(z.string()),
  pontos_negativos: z.array(z.string()),
  evidencias: z.array(
    z.object({
      mensagem_id: z.string(),
      trecho: z.string(),
      criterio: z.string(),
      natureza: z.enum(["fato", "interpretacao"]),
    }),
  ),
  falhas: z.array(z.object({ tipo: z.string(), descricao: z.string(), mensagem_id: z.string().optional() })),
  recomendacoes: z.array(z.string()),
  confianca: z.number(),
});

export type SaidaDaIa = z.infer<typeof saidaDaIaSchema>;

export type EvidenciaSanada = SaidaDaIa["evidencias"][number];
export type FalhaSanada = SaidaDaIa["falhas"][number];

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
const lista = (xs: string[]) => xs.slice(0, MAX_ITENS).map(cortar);
const clamp = (n: number, min: number, max: number) => (Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min);

export function sanearSaida(saida: SaidaDaIa, idsDaConversa: Set<string>, config: ConfigDeAvaliacao): AvaliacaoCalculada {
  const notas_por_perfil: AvaliacaoCalculada["notas_por_perfil"] = {};
  for (const entrada of saida.perfis) {
    const perfil = entrada.perfil;
    if (!config.perfis.includes(perfil) || notas_por_perfil[perfil]) continue;
    const conhecidos = new Set(CRITERIOS[perfil].map((c) => c.chave));
    const notas: Record<string, number> = {};
    for (const [chave, valor] of Object.entries(entrada.notas)) {
      if (!conhecidos.has(chave)) continue;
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
      .map((e) => ({ ...e, trecho: cortar(e.trecho), criterio: cortar(e.criterio) })),
    falhas: saida.falhas
      .filter((f) => f.mensagem_id === undefined || idsDaConversa.has(f.mensagem_id))
      .slice(0, MAX_ITENS)
      .map((f) => ({ ...f, tipo: cortar(f.tipo), descricao: cortar(f.descricao) })),
    recomendacoes: lista(saida.recomendacoes),
    confianca: clamp(saida.confianca, 0, 1),
  };
}
