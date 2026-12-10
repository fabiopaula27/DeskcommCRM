import { z } from "zod";

import { filtrosReceitaSchema } from "./filtros";

const HORA = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use o formato HH:MM.");

function fusoValido(fuso: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: fuso });
    return true;
  } catch {
    return false;
  }
}

/** Agendamento da busca na Receita — o mesmo limite na criação e em qualquer ajuste futuro. */
export const agendamentoReceitaSchema = z
  .object({
    limite_diario: z.number().int().min(1).max(1000),
    intervalo_segundos: z.number().int().min(0),
    hora_inicio: HORA,
    hora_fim: HORA,
    fuso: z.string().trim().min(1).refine(fusoValido, "Fuso horário inválido."),
    dias: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .refine((d) => new Set(d).size === d.length, "Dias repetidos."),
    semanas: z.number().int().min(1).max(12),
  })
  .strict()
  .refine((a) => a.hora_inicio < a.hora_fim, {
    path: ["hora_fim"],
    message: "A hora de término precisa ser depois da de início.",
  });

const CNPJ = z
  .string()
  .transform((v) => v.replace(/\D/g, ""))
  .refine((v) => v.length === 14, "CNPJ precisa de 14 dígitos.");

export const buscaReceitaInputSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    niche: z.string().trim().min(2).max(120),
    blacklist_cnpjs: z
      .array(CNPJ)
      .max(5000)
      .default([])
      .transform((l) => [...new Set(l)]),
    filtros: filtrosReceitaSchema,
    agendamento: agendamentoReceitaSchema,
    enriquecimento: z
      .object({
        dados_socios: z.boolean(),
        apenas_socio_admin: z.boolean(),
        verificar_whatsapp: z.boolean(),
        permitir_duplicados: z.boolean(),
      })
      .strict(),
  })
  .strict();

export type BuscaReceitaInput = z.input<typeof buscaReceitaInputSchema>;
