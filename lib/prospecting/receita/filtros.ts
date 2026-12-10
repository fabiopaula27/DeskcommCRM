import { z } from "zod";

/**
 * Filtros da busca na API do Sistema Receita (`GET /v1/empresas`).
 *
 * Os nomes são os de `Filtros` em `api/app/filtros.py`. `capital_social_*`,
 * `idade_*` e `score_*` ainda NÃO existem na API: ficam fora da tela
 * (`FILTROS_RECEITA_OCULTOS`) até ela passar a aceitá-los.
 */
export const FILTROS_RECEITA_OCULTOS = ["capital_social", "idade", "score"] as const;

const faixa = (min: number | undefined, max: number | undefined) =>
  min === undefined || max === undefined || min <= max;

export const filtrosReceitaSchema = z
  .object({
    cnae: z.array(z.number().int().positive()).default([]),
    incluir_secundarios: z.boolean().default(false),
    uf: z.array(z.string().trim().length(2).toUpperCase()).default([]),
    municipio: z.array(z.number().int().positive()).default([]),
    situacao: z.enum(["ATIVA", "BAIXADA", "INAPTA", "SUSPENSA", "NULA"]).default("ATIVA"),
    porte: z.enum(["ME", "EPP", "DEMAIS"]).optional(),
    mei: z.boolean().optional(),
    simples: z.boolean().optional(),
    matriz_filial: z.enum(["MATRIZ", "FILIAL"]).optional(),
    tem_email: z.boolean().optional(),
    tem_telefone: z.boolean().optional(),
    capital_social_min: z.number().nonnegative().optional(),
    capital_social_max: z.number().nonnegative().optional(),
    idade_min: z.number().int().nonnegative().optional(),
    idade_max: z.number().int().nonnegative().optional(),
    score_min: z.number().optional(),
    score_max: z.number().optional(),
  })
  .superRefine((f, ctx) => {
    for (const par of FILTROS_RECEITA_OCULTOS) {
      const min = f[`${par}_min`];
      const max = f[`${par}_max`];
      if (!faixa(min, max)) {
        ctx.addIssue({
          code: "custom",
          path: [`${par}_min`],
          message: "O mínimo não pode ser maior que o máximo.",
        });
      }
    }
  });

export type FiltrosReceita = z.infer<typeof filtrosReceitaSchema>;

/**
 * Query da API. A API lê lista em UM parâmetro separado por vírgula
 * (`cnae=1,2`): repetir a chave faria o Starlette ficar só com a ÚLTIMA.
 */
export function filtrosParaQuery(f: FiltrosReceita): URLSearchParams {
  const q = new URLSearchParams();
  for (const [chave, valor] of Object.entries(f)) {
    if (valor === undefined || valor === null) continue;
    if (Array.isArray(valor)) {
      if (valor.length > 0) q.set(chave, valor.join(","));
      continue;
    }
    q.set(chave, String(valor));
  }
  return q;
}
