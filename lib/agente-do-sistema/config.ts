import { z } from "zod";

import { evaluationSettingsSchema } from "@/lib/avaliacao-atendimento/config";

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
  "produtos",
] as const;

/** De onde o agente tira os produtos do negócio. */
export const FONTES_DE_PRODUTOS = ["conversa", "midia", "ambos"] as const;
export type FonteDeProdutos = (typeof FONTES_DE_PRODUTOS)[number];

export type Permissoes = Record<(typeof CHAVES_DE_PERMISSAO)[number], boolean> & {
  produtos_fonte: FonteDeProdutos;
  /** Produto do catálogo que recebe o item pedido sem equivalente; `null` = ignora o item. */
  produtos_padrao_id: string | null;
};

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PERMISSOES_PADRAO: Permissoes = {
  mover_etapa: true,
  etiquetas: true,
  campos: true,
  nota: true,
  responsavel: false,
  tarefa: false,
  central: false,
  ganho_perda: false,
  produtos: false,
  produtos_fonte: "conversa",
  produtos_padrao_id: null,
};

/** Lê o jsonb do banco: chave ausente ou com lixo cai no padrão, nunca lança. */
export function normalizarPermissoes(bruto: unknown): Permissoes {
  const p: Permissoes = { ...PERMISSOES_PADRAO };
  if (bruto && typeof bruto === "object") {
    const o = bruto as Record<string, unknown>;
    for (const k of CHAVES_DE_PERMISSAO) {
      const v = o[k];
      if (typeof v === "boolean") p[k] = v;
    }
    const f = o["produtos_fonte"];
    if (typeof f === "string" && (FONTES_DE_PRODUTOS as readonly string[]).includes(f)) {
      p.produtos_fonte = f as FonteDeProdutos;
    }
    const padrao = o["produtos_padrao_id"];
    p.produtos_padrao_id = typeof padrao === "string" && UUID_RX.test(padrao) ? padrao : null;
  }
  return p;
}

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
    produtos: z.boolean(),
    produtos_fonte: z.enum(FONTES_DE_PRODUTOS),
    produtos_padrao_id: z.string().uuid().nullable(),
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
  /** "Padrão da organização" (migration 9139). Opcional: sem ele a API não toca a coluna. */
  usa_ia_padrao: z.boolean().optional(),
  media_settings: mediaSettingsSchema.default({}),
  /** Tipo do agente (migration 9135). Agentes existentes seguem `padrao`. */
  kind: z.enum(["padrao", "atendimento"]).default("padrao"),
  /**
   * Opcional de propósito: sem ele a API não toca a coluna, e um banco sem a
   * 9135 continua criando e editando agentes padrão.
   */
  evaluation_settings: evaluationSettingsSchema.optional(),
});

export type SystemAgentInput = z.infer<typeof systemAgentInputSchema>;

/**
 * Permissões de uma rodada retroativa ("Verificar negócios anteriores"):
 * ligadas no agente ∩ `acoes` escolhidas na tela. Permissão desligada nunca
 * liga; `acoes` que não seja lista de strings desliga tudo. `produtos_fonte`
 * e `produtos_padrao_id` são mantidos.
 */
export function permissoesDaRodadaRetroativa(perms: Permissoes, acoes: unknown): Permissoes {
  const lista = Array.isArray(acoes) ? acoes.filter((a): a is string => typeof a === "string") : [];
  const p: Permissoes = { ...perms };
  for (const k of CHAVES_DE_PERMISSAO) p[k] = perms[k] && lista.includes(k);
  return p;
}
