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
    limite_diario: z
      .number({ message: "Informe o limite diário." })
      .int("Use um número inteiro.")
      .min(1, "O limite diário vai de 1 a 1000.")
      .max(1000, "O limite diário vai de 1 a 1000."),
    intervalo_segundos: z
      .number({ message: "Informe o intervalo." })
      .int("Use um número inteiro.")
      .min(0, "O intervalo não pode ser negativo."),
    hora_inicio: HORA,
    hora_fim: HORA,
    fuso: z.string().trim().min(1, "Informe o fuso horário.").refine(fusoValido, "Fuso horário inválido."),
    dias: z
      .array(z.number().int().min(0, "Dia inválido.").max(6, "Dia inválido."))
      .min(1, "Marque ao menos um dia.")
      .refine((d) => new Set(d).size === d.length, "Dias repetidos."),
    semanas: z
      .number({ message: "Informe a duração." })
      .int("Use um número inteiro.")
      .min(1, "A duração vai de 1 a 12 semanas.")
      .max(12, "A duração vai de 1 a 12 semanas."),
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
    name: z
      .string()
      .trim()
      .min(2, "O nome precisa de ao menos 2 caracteres.")
      .max(120, "O nome pode ter até 120 caracteres."),
    niche: z
      .string()
      .trim()
      .min(2, "O segmento precisa de ao menos 2 caracteres.")
      .max(120, "O segmento pode ter até 120 caracteres."),
    blacklist_cnpjs: z
      .array(CNPJ)
      .max(5000, "A lista pode ter até 5000 CNPJs.")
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
