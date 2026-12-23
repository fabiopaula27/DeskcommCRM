/**
 * Configuração da avaliação do agente de atendimento (spec 2026-12-22,
 * migration 9135). Guardada em `system_agents.evaluation_settings`.
 *
 * Perfis: `atendimento` e `comercial`, cada um com critérios de peso fixo que
 * somam 100. Peso 0 desliga o critério. O schema rejeita chave de critério
 * desconhecida e perfil ativo que não soma 100.
 */
import { z } from "zod";

export const PERFIS = ["atendimento", "comercial"] as const;
export type Perfil = (typeof PERFIS)[number];

export type CriterioDef = { chave: string; rotulo: string; peso: number };

export const CRITERIOS: Record<Perfil, readonly CriterioDef[]> = {
  atendimento: [
    { chave: "comunicacao", rotulo: "Comunicação", peso: 15 },
    { chave: "agilidade", rotulo: "Agilidade", peso: 10 },
    { chave: "entendimento", rotulo: "Entendimento", peso: 15 },
    { chave: "resolucao", rotulo: "Resolução", peso: 20 },
    { chave: "empatia", rotulo: "Empatia", peso: 15 },
    { chave: "proatividade", rotulo: "Proatividade", peso: 10 },
    { chave: "conhecimento", rotulo: "Conhecimento", peso: 5 },
    { chave: "organizacao", rotulo: "Organização", peso: 5 },
    { chave: "conflitos", rotulo: "Conflitos", peso: 3 },
    { chave: "encerramento", rotulo: "Encerramento", peso: 2 },
  ],
  comercial: [
    { chave: "oportunidade", rotulo: "Oportunidade", peso: 15 },
    { chave: "qualificacao", rotulo: "Qualificação", peso: 15 },
    { chave: "apresentacao", rotulo: "Apresentação", peso: 15 },
    { chave: "argumentacao", rotulo: "Argumentação", peso: 15 },
    { chave: "objecoes", rotulo: "Objeções", peso: 15 },
    { chave: "negociacao", rotulo: "Negociação", peso: 10 },
    { chave: "fechamento", rotulo: "Fechamento", peso: 10 },
    { chave: "follow_up", rotulo: "Follow-up", peso: 5 },
  ],
};

export const AVALIAR_APOS_HORAS_PADRAO = 2;
export const NOTA_MINIMA_ALERTA_PADRAO = 60;
/** Até quantos dias para trás o agente procura conversas para avaliar (spec 2026-12-23). */
export const JANELA_DIAS_PADRAO = 30;
export const JANELA_DIAS_MIN = 7;
export const JANELA_DIAS_MAX = 90;

export type ConfigDeAvaliacao = {
  perfis: Perfil[];
  pesos: Record<Perfil, Record<string, number>>;
  avaliar_apos_horas: number;
  alerta_central: boolean;
  nota_minima_alerta: number;
  janela_dias: number;
};

export function pesosPadrao(): Record<Perfil, Record<string, number>> {
  const out = {} as Record<Perfil, Record<string, number>>;
  for (const p of PERFIS) {
    out[p] = Object.fromEntries(CRITERIOS[p].map((c) => [c.chave, c.peso]));
  }
  return out;
}

const pesoSchema = z.number().int().min(0).max(100);

/** Pesos de um perfil: chaves desconhecidas rejeitadas, ausentes herdam o padrão. */
function pesosDoPerfil(perfil: Perfil) {
  const chaves = CRITERIOS[perfil].map((c) => c.chave);
  const padrao = pesosPadrao()[perfil];
  return z
    .record(z.string(), pesoSchema)
    .superRefine((v, ctx) => {
      for (const k of Object.keys(v)) {
        if (!chaves.includes(k)) {
          ctx.addIssue({ code: "custom", message: `Critério desconhecido: ${k}`, path: [k] });
        }
      }
    })
    .transform((v) => ({ ...padrao, ...v }));
}

export const evaluationSettingsSchema = z
  .object({
    perfis: z.array(z.enum(PERFIS)).default([...PERFIS]),
    pesos: z
      .object({
        atendimento: pesosDoPerfil("atendimento").default(() => pesosPadrao().atendimento),
        comercial: pesosDoPerfil("comercial").default(() => pesosPadrao().comercial),
      })
      .strict()
      // No zod 4 o default é o valor de SAÍDA: não passa pelo transform, então
      // tem de ser o objeto completo.
      .default(() => pesosPadrao()),
    avaliar_apos_horas: z.number().int().min(1).max(72).default(AVALIAR_APOS_HORAS_PADRAO),
    alerta_central: z.boolean().default(true),
    nota_minima_alerta: z.number().int().min(0).max(100).default(NOTA_MINIMA_ALERTA_PADRAO),
    janela_dias: z.number().int().min(JANELA_DIAS_MIN).max(JANELA_DIAS_MAX).default(JANELA_DIAS_PADRAO),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.perfis.length < 1) {
      ctx.addIssue({ code: "custom", message: "Escolha ao menos um perfil.", path: ["perfis"] });
    }
    for (const perfil of v.perfis) {
      const soma = Object.values(v.pesos[perfil]).reduce((a, b) => a + b, 0);
      if (soma !== 100) {
        ctx.addIssue({
          code: "custom",
          message: `Os pesos do perfil ${perfil} somam ${soma}; precisam somar 100.`,
          path: ["pesos", perfil],
        });
      }
    }
  })
  .transform((v): ConfigDeAvaliacao => ({ ...v, perfis: [...new Set(v.perfis)] }));

/** `{}` (o default da coluna) vira a configuração padrão. */
export const CONFIG_DE_AVALIACAO_PADRAO: ConfigDeAvaliacao = evaluationSettingsSchema.parse({});

/** Nunca lança: valor gravado inválido (ou coluna ausente) volta ao padrão. */
export function normalizarConfigDeAvaliacao(raw: unknown): ConfigDeAvaliacao {
  const r = evaluationSettingsSchema.safeParse(raw ?? {});
  return r.success ? r.data : evaluationSettingsSchema.parse({});
}

/**
 * Entrada PARCIAL (PATCH): só o que o operador mandou, sem defaults — senão não
 * dá para distinguir "não mandou" de "mandou o padrão". A validade (chaves,
 * limites, soma 100) é checada DEPOIS da fusão, por `evaluationSettingsSchema`.
 */
export const evaluationSettingsParcialSchema = z
  .object({
    perfis: z.array(z.enum(PERFIS)),
    pesos: z
      .object({
        atendimento: z.record(z.string(), z.number()),
        comercial: z.record(z.string(), z.number()),
      })
      .partial()
      .strict(),
    avaliar_apos_horas: z.number(),
    alerta_central: z.boolean(),
    nota_minima_alerta: z.number(),
    janela_dias: z.number(),
  })
  .partial()
  .strict();

export type ConfigDeAvaliacaoParcial = z.infer<typeof evaluationSettingsParcialSchema>;

/** Funde o parcial sobre o gravado (pesos por perfil, chave a chave) — devolve o objeto cru, ainda a validar. */
export function fundirConfigDeAvaliacao(gravado: ConfigDeAvaliacao, parcial: ConfigDeAvaliacaoParcial): unknown {
  const { pesos, ...resto } = parcial;
  return {
    ...gravado,
    ...resto,
    pesos: {
      atendimento: { ...gravado.pesos.atendimento, ...(pesos?.atendimento ?? {}) },
      comercial: { ...gravado.pesos.comercial, ...(pesos?.comercial ?? {}) },
    },
  };
}
