import { z } from "zod";

import { mediaSettingsSchema } from "./media-settings";

export const CHAVES_DE_PERMISSAO = [
  "mover_etapa",
  "etiquetas",
  "campos",
  "nota",
  "responsavel",
  "tarefa",
  "central",
  "ganho_perda",
] as const;

export type Permissoes = Record<(typeof CHAVES_DE_PERMISSAO)[number], boolean>;

export const PERMISSOES_PADRAO: Permissoes = {
  mover_etapa: true,
  etiquetas: true,
  campos: true,
  nota: true,
  responsavel: false,
  tarefa: false,
  central: false,
  ganho_perda: false,
};

export const LIMITE_DIARIO_PADRAO = 500;

const permissoesSchema = z
  .object({
    mover_etapa: z.boolean(),
    etiquetas: z.boolean(),
    campos: z.boolean(),
    nota: z.boolean(),
    responsavel: z.boolean(),
    tarefa: z.boolean(),
    central: z.boolean(),
    ganho_perda: z.boolean(),
  })
  .partial()
  .strict()
  .default({})
  .transform((p): Permissoes => {
    const limpo = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
    return { ...PERMISSOES_PADRAO, ...limpo };
  });

export const systemAgentInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  instructions: z.string().max(20000),
  pipeline_ids: z.array(z.string().uuid()).max(50),
  permissions: permissoesSchema,
  read_media: z.boolean().default(true),
  daily_run_limit: z.number().int().min(1).max(100000).default(LIMITE_DIARIO_PADRAO),
  enabled: z.boolean().default(false),
  credential_id: z.string().uuid().nullable().optional(),
  model: z.string().max(200).nullable().optional(),
  media_settings: mediaSettingsSchema.default({}),
});

export type SystemAgentInput = z.infer<typeof systemAgentInputSchema>;
