/**
 * Ferramentas do agente do sistema: as três locais e as guardas.
 *
 * O conjunto final é SEMPRE filtrado por `ferramentasPermitidas` (regras.ts):
 * envio e apagamento ficam fora por ausência, não por instrução de prompt.
 * Duas escritas ganham guarda determinística antes de chegar ao handler MCP:
 * mover etapa (escopo de funil, ganho/perda, mudança humana recente) e
 * etiquetas (mudança humana recente). A recusa volta ao modelo como
 * `{ ok: false, erro_de_ensino }` e entra no registro como ação recusada.
 *
 * O resumo de cada ação NUNCA carrega texto da conversa: só nome de etapa,
 * etiquetas e nomes de campo.
 */
import { tool, type Tool } from "ai";
import { z } from "zod";

import type { FonteDeProdutos, Permissoes } from "@/lib/agente-do-sistema/config";
import { LIMITE_DO_CATALOGO_NO_PROMPT, type ItemSemCatalogo, type PedidoDeProduto } from "@/lib/agente-do-sistema/produtos";
import {
  ferramentasPermitidas,
  mudancaHumanaRecente,
  podeMoverPara,
  type AtividadeRecente,
} from "@/lib/agente-do-sistema/regras";

export const FERRAMENTAS_LOCAIS = ["registrar_nota", "criar_tarefa", "abrir_aviso_central", "preencher_produtos"] as const;
const LEITURAS = new Set(["crm_get_lead", "crm_list_stages", "crm_list_tags"]);

export interface AcaoDoTurno {
  ferramenta: string;
  alvo: string | null;
  resumo: string;
  status: "feita" | "recusada" | "falhou";
  motivo?: MotivoDaRecusa;
}

export type MotivoDaRecusa =
  | "mudanca_humana_recente"
  | "outro_funil"
  | "ganho_perda_sem_permissao"
  | "outro_alvo"
  | "campo_nao_permitido"
  | "fonte_sem_midia";

export interface EtapaDoEscopo {
  id: string;
  name: string;
  pipeline_id: string;
  kind: "open" | "won" | "lost";
}

export interface ContextoDasGuardas {
  agente: { pipeline_ids: string[]; permissions: Permissoes };
  leadId: string;
  contactId: string;
  conversationId: string;
  etapas: EtapaDoEscopo[];
  atividades: AtividadeRecente[];
  agora: Date;
  /** Coletor do turno — cada chamada de escrita deixa uma linha aqui. */
  acoes: AcaoDoTurno[];
  /** A rodada leu documento/foto? Só a fonte `midia` de produtos consulta. */
  leuMidia?: boolean;
}

export interface PortasLocais {
  nota(texto: string): Promise<void>;
  tarefa(p: { titulo: string; vence_em_dias: number; prioridade: "low" | "medium" | "high" | "urgent" }): Promise<{ ok: boolean; erro?: string }>;
  aviso(p: { titulo: string; corpo: string | null }): Promise<void>;
  /** Ausente = a porta não existe neste ambiente, e a ferramenta não é montada. */
  produtos?(itens: PedidoDeProduto[], semCatalogo?: ItemSemCatalogo[]): Promise<ResultadoDeProdutos>;
}

export interface ResultadoDeProdutos {
  ok: boolean;
  adicionados: number;
  ja_no_negocio: number;
  /** `product_id` fora do catálogo ativo da organização — nada foi criado para eles. */
  ignorados: string[];
  valor_atualizado: boolean;
  erro?: string;
}

/** O que a ferramenta de produtos mostra ao modelo — nome, id e tipo de preço. */
export interface OpcoesDeProdutos {
  catalogo: { id: string; nome: string; tipo_de_preco: "fixo" | "orcamento" }[];
  fonte: FonteDeProdutos;
  leuMidia: boolean;
  /** Produto padrão configurado E ainda ativo no catálogo; ausente = item sem equivalente é descartado. */
  padrao?: { id: string; nome: string };
}

export const ENSINO = {
  outro_funil:
    "Recusado: essa etapa não pertence a um funil do seu escopo. Use só as etapas listadas no contexto. Nada foi movido.",
  ganho_perda_sem_permissao:
    "Recusado: você não tem permissão para marcar ganho ou perda. Deixe a etapa como está. Nada foi movido.",
  etapa_humana:
    "Recusado: uma pessoa mudou a etapa deste negócio há menos de 10 minutos. Não mexa na etapa agora.",
  outro_alvo:
    "Recusado: você só pode mexer no negócio deste atendimento (o lead_id, contact_id e conversation_id do contexto). Nada foi alterado.",
  responsavel_no_update:
    "Recusado: responsável não se muda por crm_update_lead. Use crm_assign_conversation (se você tiver essa permissão). Nada foi alterado.",
  tags_no_update:
    "Recusado: etiquetas não se mudam por crm_update_lead. Use crm_manage_tags. Nada foi alterado.",
  so_custom_fields:
    "Recusado: em crm_update_lead você só pode preencher custom_fields (lead_id + custom_fields). Nada foi alterado.",
  fonte_sem_midia:
    "Recusado: você só pode preencher produtos a partir de documento ou foto, e nesta rodada nenhum foi lido. Nada foi alterado.",
  etiqueta_humana:
    "Recusado: uma pessoa mudou as etiquetas deste negócio há menos de 10 minutos. Não mexa nas etiquetas agora.",
} as const;

type Recusa = { ok: false; erro_de_ensino: string; motivo: MotivoDaRecusa };

function falhouResultado(r: unknown): boolean {
  if (r === null || typeof r !== "object") return false;
  const o = r as Record<string, unknown>;
  return "error" in o || o["ok"] === false || o["permitido"] === false;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function resumir(nome: string, input: Record<string, unknown>, etapas: EtapaDoEscopo[]): { alvo: string | null; resumo: string } {
  switch (nome) {
    case "crm_move_lead_stage": {
      const etapa = etapas.find((e) => e.id === input["to_stage_id"]);
      return { alvo: str(input["lead_id"]), resumo: `etapa → ${etapa?.name ?? "?"}` };
    }
    case "crm_manage_tags": {
      const add = Array.isArray(input["add"]) ? (input["add"] as unknown[]).map(String) : [];
      const rem = Array.isArray(input["remove"]) ? (input["remove"] as unknown[]).map(String) : [];
      const partes = [...add.map((t) => `+${t}`), ...rem.map((t) => `-${t}`)];
      return { alvo: str(input["target_id"]), resumo: `etiquetas ${partes.join(" ")}`.slice(0, 200) };
    }
    case "crm_update_lead": {
      const campos = Object.keys(input).filter((k) => k !== "lead_id");
      return { alvo: str(input["lead_id"]), resumo: `campos: ${campos.join(", ")}`.slice(0, 200) };
    }
    case "crm_propose_lead_fields_from_document":
      return { alvo: str(input["lead_id"]), resumo: "campos propostos para revisão" };
    case "registrar_nota":
      return { alvo: null, resumo: "nota registrada" };
    case "criar_tarefa":
      return { alvo: null, resumo: "tarefa criada" };
    case "abrir_aviso_central":
      return { alvo: null, resumo: "aviso aberto na Central" };
    case "preencher_produtos": {
      const n = Array.isArray(input["itens"]) ? (input["itens"] as unknown[]).length : 0;
      return { alvo: null, resumo: `produtos: ${n} item(ns)` };
    }
    case "crm_assign_conversation":
      return { alvo: str(input["conversation_id"]), resumo: "responsável alterado" };
    default:
      return { alvo: null, resumo: nome };
  }
}

/** A guarda de cada escrita guardada. `null` = segue para o handler. */
/** O alvo da chamada é o do turno? `true` = sim (ou a ferramenta não tem alvo). */
function alvoDoTurno(nome: string, input: Record<string, unknown>, ctx: ContextoDasGuardas): boolean {
  // A proposta de campos exige o alvo: sem `lead_id` não há o que conferir.
  if (nome === "crm_propose_lead_fields_from_document" && input["lead_id"] !== ctx.leadId) return false;
  if ("lead_id" in input && input["lead_id"] !== ctx.leadId) return false;
  if ("contact_id" in input && input["contact_id"] !== undefined && input["contact_id"] !== ctx.contactId) return false;
  if ("conversation_id" in input && input["conversation_id"] !== ctx.conversationId) return false;
  if (nome === "crm_manage_tags") {
    const esperado =
      input["target_kind"] === "lead" ? ctx.leadId
      : input["target_kind"] === "contact" ? ctx.contactId
      : input["target_kind"] === "conversation" ? ctx.conversationId
      : null;
    if (esperado === null || input["target_id"] !== esperado) return false;
  }
  return true;
}

function guarda(nome: string, input: Record<string, unknown>, ctx: ContextoDasGuardas): { erro: string; motivo: MotivoDaRecusa } | null {
  if (!alvoDoTurno(nome, input, ctx)) return { erro: ENSINO.outro_alvo, motivo: "outro_alvo" };
  if (nome === "crm_update_lead") {
    const chaves = Object.keys(input).filter((k) => input[k] !== undefined && k !== "lead_id");
    if (chaves.includes("owner_user_id") || chaves.includes("owner_agent_id")) {
      return { erro: ENSINO.responsavel_no_update, motivo: "campo_nao_permitido" };
    }
    if (chaves.includes("tags")) return { erro: ENSINO.tags_no_update, motivo: "campo_nao_permitido" };
    if (chaves.some((k) => k !== "custom_fields")) return { erro: ENSINO.so_custom_fields, motivo: "campo_nao_permitido" };
  }
  if (nome === "crm_move_lead_stage") {
    const etapa = ctx.etapas.find((e) => e.id === input["to_stage_id"]);
    if (!etapa) return { erro: ENSINO.outro_funil, motivo: "outro_funil" };
    const pode = podeMoverPara(etapa, ctx.agente);
    if (!pode.ok) return { erro: ENSINO[pode.motivo], motivo: pode.motivo };
    if (mudancaHumanaRecente(ctx.atividades, "etapa", ctx.agora)) {
      return { erro: ENSINO.etapa_humana, motivo: "mudanca_humana_recente" };
    }
  }
  if (nome === "preencher_produtos" && ctx.agente.permissions.produtos_fonte === "midia" && !ctx.leuMidia) {
    return { erro: ENSINO.fonte_sem_midia, motivo: "fonte_sem_midia" };
  }
  if (nome === "crm_manage_tags" && mudancaHumanaRecente(ctx.atividades, "etiqueta", ctx.agora)) {
    return { erro: ENSINO.etiqueta_humana, motivo: "mudanca_humana_recente" };
  }
  return null;
}

function envolver(nome: string, original: Tool, ctx: ContextoDasGuardas): Tool {
  const exec = original.execute;
  if (!exec) return original;
  return {
    ...original,
    execute: async (input: unknown, opts: unknown) => {
      const args = (input ?? {}) as Record<string, unknown>;
      const { alvo, resumo } = resumir(nome, args, ctx.etapas);
      const recusa = guarda(nome, args, ctx);
      if (recusa) {
        ctx.acoes.push({ ferramenta: nome, alvo, resumo, status: "recusada", motivo: recusa.motivo });
        const r: Recusa = { ok: false, erro_de_ensino: recusa.erro, motivo: recusa.motivo };
        return r;
      }
      try {
        const r = await (exec as (i: unknown, o: unknown) => Promise<unknown>)(input, opts);
        ctx.acoes.push({ ferramenta: nome, alvo, resumo, status: falhouResultado(r) ? "falhou" : "feita" });
        return r;
      } catch (err) {
        ctx.acoes.push({ ferramenta: nome, alvo, resumo, status: "falhou" });
        throw err;
      }
    },
  } as Tool;
}

const INSTRUCAO_DA_FONTE: Record<FonteDeProdutos, string> = {
  conversa: "Use só o que foi dito no texto da conversa.",
  midia: "Use só o que estiver em documento ou foto lido nesta rodada; ignore o texto da conversa.",
  ambos: "Use o texto da conversa e os documentos ou fotos lidos nesta rodada.",
};

function descricaoDeProdutos(o: OpcoesDeProdutos): string {
  const linhas = o.catalogo
    .slice(0, LIMITE_DO_CATALOGO_NO_PROMPT)
    .map((p) => `- ${p.id} · ${p.nome}${p.tipo_de_preco === "orcamento" ? " (sob orçamento)" : ""}`);
  return [
    "Vincula ao negócio produtos e serviços do catálogo que o cliente quer. Só acrescenta: nunca remove,",
    "e produto que já está no negócio não é repetido. Use apenas os ids da lista abaixo; nunca invente.",
    "Informe preco_unit_cents só quando a fonte citar um valor fechado explícito; senão deixe vazio.",
    INSTRUCAO_DA_FONTE[o.fonte],
    ...(o.padrao
      ? [
          `Item pedido que NÃO tem equivalente no catálogo: não o descarte — informe-o em itens_sem_catalogo com nome e preco_unit_cents (em centavos, o valor citado na fonte; sem preço na fonte, omita — nunca invente).`,
          `O sistema lança todos juntos numa linha do produto "${o.padrao.nome}" e anota os nomes no negócio. Não use itens_sem_catalogo para item que existe no catálogo, e não ponha "${o.padrao.nome}" em itens.`,
        ]
      : []),
    "Catálogo:",
    ...(linhas.length > 0 ? linhas : ["(vazio — não há o que vincular)"]),
  ].join("\n");
}

export function ferramentasLocais(p: PortasLocais, produtos?: OpcoesDeProdutos): Record<string, Tool> {
  const extras: Record<string, Tool> = {};
  const porta = p.produtos?.bind(p);
  if (porta && produtos) {
    const itemDoCatalogo = z.object({
      product_id: z.string().uuid(),
      quantidade: z.number().positive().max(1_000_000).optional(),
      preco_unit_cents: z.number().int().min(0).optional(),
    });
    if (produtos.padrao) {
      extras["preencher_produtos"] = tool({
        description: descricaoDeProdutos(produtos),
        inputSchema: z
          .object({
            itens: z.array(itemDoCatalogo).max(20).default([]),
            itens_sem_catalogo: z
              .array(
                z.object({
                  nome: z.string().trim().min(1).max(120),
                  preco_unit_cents: z.number().int().min(0).optional(),
                  quantidade: z.number().positive().max(1_000_000).optional(),
                }),
              )
              .max(20)
              .default([]),
          })
          .refine((v) => v.itens.length + v.itens_sem_catalogo.length > 0, { message: "informe ao menos um item" }),
        execute: async ({ itens, itens_sem_catalogo }) => porta(itens, itens_sem_catalogo),
      });
    } else {
      extras["preencher_produtos"] = tool({
        description: descricaoDeProdutos(produtos),
        inputSchema: z.object({ itens: z.array(itemDoCatalogo).min(1).max(20) }),
        execute: async ({ itens }) => porta(itens),
      });
    }
  }
  return {
    ...extras,
    registrar_nota: tool({
      description: "Registra uma nota na linha do tempo do negócio. Não fala com o cliente.",
      inputSchema: z.object({ texto: z.string().trim().min(1).max(2000) }),
      execute: async ({ texto }) => {
        await p.nota(texto);
        return { ok: true };
      },
    }),
    criar_tarefa: tool({
      description: "Cria uma tarefa interna para o responsável do negócio.",
      inputSchema: z.object({
        titulo: z.string().trim().min(1).max(200),
        vence_em_dias: z.number().int().min(0).max(365).default(0),
        prioridade: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
      }),
      execute: async (i) => p.tarefa(i),
    }),
    abrir_aviso_central: tool({
      description: "Abre um aviso na Central para a equipe olhar esta conversa.",
      inputSchema: z.object({ titulo: z.string().trim().min(1).max(200), corpo: z.string().max(1000).optional() }),
      execute: async ({ titulo, corpo }) => {
        await p.aviso({ titulo, corpo: corpo ?? null });
        return { ok: true };
      },
    }),
  };
}

/** Os ids que o turno pede ao catálogo MCP — os permitidos, menos os locais. */
export function idsDoCatalogo(permissoes: Permissoes): string[] {
  return ferramentasPermitidas(permissoes).filter((n) => !(FERRAMENTAS_LOCAIS as readonly string[]).includes(n));
}

/**
 * O conjunto final: MCP + locais, filtrado por `ferramentasPermitidas`, com
 * toda escrita envolvida (registro) e as guardadas protegidas.
 */
export function montarConjunto(
  mcp: Record<string, Tool>,
  locais: Record<string, Tool>,
  ctx: ContextoDasGuardas,
): Record<string, Tool> {
  const permitidas = new Set(ferramentasPermitidas(ctx.agente.permissions));
  const todas: Record<string, Tool> = { ...mcp, ...locais };
  const saida: Record<string, Tool> = {};
  for (const [nome, t] of Object.entries(todas)) {
    if (!permitidas.has(nome)) continue;
    saida[nome] = LEITURAS.has(nome) ? t : envolver(nome, t, ctx);
  }
  return saida;
}
