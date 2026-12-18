/**
 * Novidades da plataforma — contrato de entrada e saída.
 * `itens` aceita lista ou texto multilinha (o textarea do admin); vazias saem.
 */
import { z } from "zod";

export const TIPOS_DE_NOVIDADE = ["funcao", "correcao"] as const;
export type TipoDeNovidade = (typeof TIPOS_DE_NOVIDADE)[number];

export const ROTULO_DO_TIPO: Record<TipoDeNovidade, string> = {
  funcao: "Novas funções",
  correcao: "Correções",
};

const itensSchema = z
  .union([z.string(), z.array(z.string())])
  .default([])
  .transform((v) =>
    (Array.isArray(v) ? v : v.split(/\r?\n/)).map((l) => l.trim()).filter((l) => l.length > 0),
  )
  .pipe(z.array(z.string().max(200)).max(20));

export const novidadeSchema = z.object({
  tipo: z.enum(TIPOS_DE_NOVIDADE),
  titulo: z.string().trim().min(1).max(120),
  resumo: z.string().trim().min(1).max(280),
  itens: itensSchema,
});

export const edicaoDeNovidadeSchema = novidadeSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "nada para alterar" });

export type Novidade = {
  id: string;
  tipo: TipoDeNovidade;
  titulo: string;
  resumo: string;
  itens: string[];
  created_at: string;
};

export const COLUNAS_DA_NOVIDADE = "id, tipo, titulo, resumo, itens, created_at";
