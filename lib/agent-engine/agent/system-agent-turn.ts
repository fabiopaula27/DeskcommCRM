/**
 * Handler do job `system_agent_turn` — o AGENTE DO SISTEMA.
 *
 * Lê a conversa do lead (inclusive foto e PDF) e opera o CRM conforme as
 * instruções em texto livre do dono. NUNCA fala com o cliente: o conjunto de
 * ferramentas não tem envio (ausência, não instrução — ver
 * `system-agent-tools.ts` e a cerca `tests/unit/agente-do-sistema-nunca-envia.test.ts`).
 *
 * Ordem (cada pulo grava UMA linha em `system_agent_runs`):
 *  1. relê o agente (org do job) — sumiu/desligado → `pulado:desligado`;
 *  2. execuções de hoje no fuso da org, sem os `pulado:*` → `pulado:limite_diario`;
 *  3. lead ativo do contato num funil do agente → senão `pulado:sem_lead`;
 *  4. contexto (30 mensagens, mídia, card, etapas) e ferramentas guardadas;
 *  5. modelo. Orçamento/interruptor de gasto → `pulado:orcamento` (ver abaixo);
 *     escrita feita → `agiu`; nada → `nada_a_fazer`; exceção → `erro` + relança.
 *
 * ⚠️ ORÇAMENTO. O gate de gasto da organização (e a chave da instalação, o
 * kill switch) mora DENTRO de `runModelCall` (`aplicarOrcamento`), e recusa
 * antes de sair byte para o provedor com `LlmBudgetExceededError` — é o mesmo
 * gate que o turno de conversa usa (`comHandoffSeOrcamentoAcabar` captura o
 * mesmo erro). Reimplementar a leitura aqui seria uma segunda régua para a
 * mesma pergunta; por isso o passo do orçamento é a captura desse erro, que
 * acontece antes de qualquer ferramenta rodar.
 *
 * ⚠️ Service role / pool: TODA consulta filtra `organization_id`, que vem da
 * row do job — nunca do payload. O registro guarda ações e a razão do modelo,
 * NUNCA texto da conversa.
 */
import type pg from "pg";
import type { ModelMessage, Tool } from "ai";
import { z } from "zod";

import { normalizarPermissoes, permissoesDaRodadaRetroativa, type Permissoes } from "@/lib/agente-do-sistema/config";
import {
  BUCKET_DO_EXEMPLO,
  EXEMPLO_MAX_BYTES,
  TIPOS_DE_MIDIA,
  exemploPertenceAoAgente,
  mimeDosBytes,
  normalizarMediaSettings,
  origemAceita,
  semConfiguracaoDeMidia,
  tipoDaMidia,
  type MediaSettings,
  type TipoDeMidia,
} from "@/lib/agente-do-sistema/media-settings";
import {
  LIMITE_DO_CATALOGO_NO_PROMPT,
  montarPedidos,
  notaDeSemCatalogo,
  planejarProdutos,
  type ItemExistente,
  type ProdutoDoCatalogo,
} from "@/lib/agente-do-sistema/produtos";
import { DESFECHOS_QUE_CONTAM_NO_LIMITE, dentroDoLimite, inicioDoDia, JANELA_MUDANCA_HUMANA_MS, type AtividadeRecente } from "@/lib/agente-do-sistema/regras";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { buildLeadActivityRow } from "@/lib/leads/activity-emitter";
import { emitAgentActivityForContact } from "@/lib/leads/agent-activity";
import { renderAgora } from "@/lib/tempo/agora";

import { withFields } from "../obs/logger";
import type { JobRow } from "../queue/queue";
import { insertInboxItem } from "../db/repository";
import { buildMcpTurnTools } from "../edge/crm/mcp-tools";
import { corpoDaMensagem, type LeadContextMessage } from "../edge/crm/get-lead-context";
import { LlmBudgetExceededError, runModelCall } from "../edge/llm/run-model-call";
import { lerIaPadraoPeloPool } from "@/lib/ai/ia-padrao";
import { resolveOrgLlmConfig } from "../edge/llm/credentials";
import type { PublishedAgentConfig } from "./agent-config";
import { fusoDaOrganizacao } from "./fuso-da-org";
import type { InboundTurnDeps } from "./inbound-turn";
import { buildNativeMediaParts, type NativeMediaPart } from "./media-parts";
import {
  ferramentasLocais,
  idsDoCatalogo,
  montarConjunto,
  type AcaoDoTurno,
  type EtapaDoEscopo,
  type PortasLocais,
} from "./system-agent-tools";

export const LIMITE_DE_MENSAGENS = 30;
export const LIMITE_DE_MIDIAS = 4;
export const LIMITE_DA_RAZAO = 2000;
const MAX_STEPS = 8;

export type DesfechoDoAgente =
  | "agiu"
  | "nada_a_fazer"
  | "pulado:desligado"
  | "pulado:sem_lead"
  | "pulado:limite_diario"
  | "pulado:orcamento"
  | "pulado:mudanca_humana_recente"
  | "erro";

export const systemAgentTurnPayloadSchema = z
  .object({
    system_agent_id: z.string().uuid(),
    conversation_id: z.string().min(1),
    message_id: z.string().min(1),
  })
  .passthrough();

export interface AgenteDoTurno {
  id: string;
  name: string;
  enabled: boolean;
  instructions: string;
  credential_id: string | null;
  model: string | null;
  /** "Padrão da organização" (9139): provedor/modelo/chave da INSTALAÇÃO, resolvidos no seam. */
  usa_ia_padrao?: boolean;
  pipeline_ids: string[];
  permissions: Permissoes;
  read_media: boolean;
  daily_run_limit: number;
  created_by?: string | null;
  /** v2 — "de quem ler", instrução e exemplo por tipo. Ausente = sem configuração. */
  media_settings?: MediaSettings;
}

export interface LeadDoTurno {
  id: string;
  pipeline_id: string;
  stage_id: string;
  title: string | null;
  tags: string[];
  custom_fields: Record<string, unknown>;
}

export interface ProdutosDoNegocioNoTurno {
  valor_cents: number | null;
  itens: { nome: string; quantidade: number; preco_unit_cents: number | null }[];
}

export interface EscolhaDoModelo {
  provider: string;
  model: string;
}

export interface SaidaDoModelo {
  texto: string;
  inputTokens: number | null;
  outputTokens: number | null;
  costCents: number | null;
}

export interface ExecucaoDoAgente {
  organization_id: string;
  system_agent_id: string;
  contact_id: string | null;
  lead_id: string | null;
  conversation_id: string | null;
  job_id: string | null;
  outcome: DesfechoDoAgente;
  actions: AcaoDoTurno[];
  reason: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd_micros: number | null;
}

export interface PortasDoTurno {
  agente(orgId: string, id: string): Promise<AgenteDoTurno | null>;
  fuso(orgId: string): Promise<string | null>;
  /** Execuções desde `desde`, SEM as `pulado:*`. */
  execucoesDesde(orgId: string, agentId: string, desde: Date): Promise<number>;
  leadAtivo(orgId: string, contactId: string, pipelineIds: string[]): Promise<LeadDoTurno | null>;
  etapas(orgId: string, pipelineIds: string[]): Promise<EtapaDoEscopo[]>;
  mensagens(orgId: string, conversationId: string, limite: number): Promise<MensagemDoTurno[]>;
  atividadesRecentes(orgId: string, leadId: string, desde: Date): Promise<AtividadeRecente[]>;
  /**
   * Provedor e modelo que a chamada do turno vai usar — os MESMOS para a mídia.
   * `null` = nada configurado: a mídia é pulada (nunca modelo vazio).
   */
  resolverModelo(orgId: string, agente: AgenteDoTurno): Promise<EscolhaDoModelo | null>;
  /** Recebe as mensagens JÁ filtradas por "de quem ler" (mídia vetada vem sem `media_storage_path`). */
  midia(orgId: string, agente: AgenteDoTurno, mensagens: LeadContextMessage[], escolha: EscolhaDoModelo): Promise<NativeMediaPart[]>;
  /** Exemplo do tipo, do Storage. `null` quando não carrega — nunca lança. */
  exemplo(orgId: string, agente: AgenteDoTurno, tipo: TipoDeMidia, path: string): Promise<NativeMediaPart | null>;
  ferramentasMcp(
    orgId: string,
    agente: AgenteDoTurno,
    ids: { jobId: string; contactId: string; conversationId: string },
    toolIds: string[],
  ): Promise<{ tools: Record<string, Tool>; cleanup: () => Promise<void> } | null>;
  /**
   * Produtos ATIVOS do catálogo da organização (no máx. 200). Opcional: sem a
   * porta, a ferramenta de produtos não é montada.
   */
  catalogo?(orgId: string): Promise<ProdutoDoCatalogo[]>;
  /** Produtos já no negócio + valor atual — o agente precisa ver o que existe para não repetir nem gravar em campo. */
  produtosDoNegocio?(orgId: string, leadId: string): Promise<ProdutosDoNegocioNoTurno>;
  locais(ctx: { orgId: string; agente: AgenteDoTurno; lead: LeadDoTurno; contactId: string; conversationId: string; jobId: string }): PortasLocais;
  modelo(entrada: {
    orgId: string;
    agente: AgenteDoTurno;
    jobId: string;
    contactId: string;
    system: string;
    messages: ModelMessage[];
    tools: Record<string, Tool>;
  }): Promise<SaidaDoModelo>;
  registrar(run: ExecucaoDoAgente): Promise<void>;
  atividade(orgId: string, contactId: string, agentId: string, jobId: string, resumo: string): Promise<void>;
}

/**
 * A moldura fixa. As instruções do dono entram DEPOIS dela, e ela é quem
 * decide o que não se negocia.
 */
export const MOLDURA_DO_AGENTE_DO_SISTEMA =
  "Você é um agente do sistema de um CRM. Você lê a conversa de um cliente com a empresa e " +
  "mantém o CRM em dia conforme as instruções do dono, abaixo.\n\n" +
  "VOCÊ NUNCA ESCREVE PARA O CLIENTE. Você não tem como enviar mensagem e não deve tentar.\n" +
  "Aja só quando a conversa justificar. Se nada pede ação, não faça nada — um turno sem ação é válido.\n" +
  "Use apenas as etapas e o negócio informados no contexto; nunca invente identificadores.\n" +
  "Ao terminar, explique o motivo do que fez (ou de não ter feito nada) em UMA frase.";

export const REGRA_DE_PRODUTOS =
  "## Produtos e serviços do negócio\n" +
  "Quando a conversa, um orçamento ou uma proposta indicar produtos ou serviços, vincule-os ao negócio com a ação " +
  "preencher_produtos — nunca em campo personalizado. Ligue cada item ao produto do catálogo de nome equivalente " +
  "(ignore maiúsculas, acentos e variações pequenas); item sem equivalente no catálogo fica de fora. " +
  "Se o documento trouxer o preço de um item, informe-o em centavos. O valor do negócio é atualizado pelo sistema " +
  "a partir dos produtos: não grave valor nem nomes de produtos em campos.";

/** Com produto padrão ativo, o item sem equivalente não fica de fora: vai em itens_sem_catalogo, com o preço. */
export function regraDeProdutosComPadrao(nomeDoPadrao: string): string {
  return REGRA_DE_PRODUTOS.replace(
    "item sem equivalente no catálogo fica de fora. ",
    `item sem equivalente no catálogo NÃO fica de fora: informe-o em itens_sem_catalogo, com o nome e o preço em centavos ` +
      `(o sistema lança tudo numa linha do produto "${nomeDoPadrao}"). `,
  );
}

function montarSystem(agente: AgenteDoTurno, opts: { produtos?: boolean; padraoNome?: string } = {}): string {
  const instr = agente.instructions.trim();
  const regra = opts.padraoNome !== undefined ? regraDeProdutosComPadrao(opts.padraoNome) : REGRA_DE_PRODUTOS;
  const base = opts.produtos ? `${MOLDURA_DO_AGENTE_DO_SISTEMA}\n\n${regra}` : MOLDURA_DO_AGENTE_DO_SISTEMA;
  return instr === "" ? base : `${base}\n\n## Instruções do dono\n${instr}`;
}

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");

function blocoDeProdutos(p: ProdutosDoNegocioNoTurno): string[] {
  const itens = p.itens.map(
    (i) => `- ${i.nome} · ${i.quantidade} × ${i.preco_unit_cents === null ? "a definir" : reais(i.preco_unit_cents)}`,
  );
  return [
    "## Produtos e valor do negócio",
    ...(itens.length > 0 ? itens : ["(nenhum produto vinculado ainda)"]),
    `Valor do negócio: ${p.valor_cents === null || p.valor_cents === 0 ? "(vazio)" : reais(p.valor_cents)}`,
    "",
  ];
}

function montarBriefing(input: {
  agoraBlock: string;
  lead: LeadDoTurno;
  etapas: EtapaDoEscopo[];
  mensagens: LeadContextMessage[];
  contactId: string;
  conversationId: string;
  produtos?: ProdutosDoNegocioNoTurno | null;
}): string {
  const etapaAtual = input.etapas.find((e) => e.id === input.lead.stage_id);
  const linhas: string[] = [];
  if (input.agoraBlock) linhas.push(input.agoraBlock, "");
  linhas.push(
    "## Negócio",
    `lead_id=${input.lead.id} · contact_id=${input.contactId} · conversation_id=${input.conversationId}`,
    `Título: ${input.lead.title ?? "(sem título)"}`,
    `Etapa atual: ${etapaAtual?.name ?? input.lead.stage_id}`,
    `Etiquetas: ${input.lead.tags.length ? input.lead.tags.join(", ") : "(nenhuma)"}`,
    `Campos: ${JSON.stringify(input.lead.custom_fields ?? {})}`,
    "",
    "## Etapas disponíveis (use o id em crm_move_lead_stage)",
    ...input.etapas.map((e) => `- ${e.id} · ${e.name}${e.kind === "open" ? "" : ` (${e.kind === "won" ? "ganho" : "perda"})`}`),
    "",
    ...(input.produtos ? blocoDeProdutos(input.produtos) : []),
    "## Conversa (mais antiga primeiro)",
    ...input.mensagens.map((m) => `[${m.direction === "inbound" ? "cliente" : "empresa"} ${m.sent_at}] ${m.body}`),
  );
  return linhas.join("\n");
}

/** Mensagem do turno: o contexto + id (para achar quem acordou) e a legenda crua (sem o derivado). */
export type MensagemDoTurno = LeadContextMessage & { id?: string; legenda?: string | null };

export const MARCADOR_ARQUIVO_NAO_LIDO = "[arquivo não lido]";

/**
 * O que o modelo vê de cada mídia.
 *
 * 1. "De quem ler": mídia cuja direção não casa com a origem do tipo (ou de
 *    tipo desligado/não configurado, ou com `read_media` desligado) perde o
 *    arquivo E o derivado (OCR/transcrição/visão): o corpo vira a legenda crua
 *    + `[arquivo não lido]`. Agente sem nenhum tipo configurado (anterior à v2)
 *    mantém o comportamento antigo: corpo intocado, arquivo só do lead.
 * 2. Só mídia NOVA vai como arquivo: a da mensagem que acordou o turno
 *    (`payload.message_id`) e as posteriores — o debounce junta a rajada depois
 *    dela no mesmo job. A anterior já foi lida num turno anterior: re-anexá-la
 *    re-cobraria a visão a cada mensagem de texto. Ela segue no texto pelo
 *    derivado. Mensagem que acordou fora da janela → nenhum arquivo.
 */
export function filtrarMidiaPorOrigem(
  mensagens: MensagemDoTurno[],
  settings: MediaSettings,
  opts: { readMedia?: boolean; acordouId?: string | null } = {},
): MensagemDoTurno[] {
  const legado = semConfiguracaoDeMidia(settings);
  const readMedia = opts.readMedia ?? true;
  const desde = opts.acordouId === undefined ? 0 : mensagens.findIndex((m) => m.id === opts.acordouId);
  return mensagens.map((m, i) => {
    if (!m.media_storage_path) return m;
    const tipo = tipoDaMidia(m.type, m.media_mime);
    const cfg = tipo ? settings[tipo] : undefined;
    const aceita = legado
      ? m.direction === "inbound"
      : readMedia && cfg !== undefined && cfg.ativo && origemAceita(cfg.origem, m.direction);
    if (!aceita) {
      if (legado) return { ...m, media_storage_path: null };
      const legenda = (m.legenda ?? "").trim();
      return { ...m, media_storage_path: null, body: legenda ? `${legenda} ${MARCADOR_ARQUIVO_NAO_LIDO}` : MARCADOR_ARQUIVO_NAO_LIDO };
    }
    const nova = desde >= 0 && i >= desde;
    return nova ? m : { ...m, media_storage_path: null };
  });
}

function tipoDaParte(p: NativeMediaPart): TipoDeMidia | null {
  if (p.mediaType.startsWith("image/")) return "foto";
  if (p.mediaType === "application/pdf") return "documento";
  return null;
}

const NOME_DO_TIPO: Record<TipoDeMidia, string> = { foto: "foto", documento: "documento (PDF)" };

/** Instrução + exemplo de cada tipo presente, rotulados, ANTES dos arquivos recebidos. */
async function montarConteudoDeMidia(
  orgId: string,
  agente: AgenteDoTurno,
  settings: MediaSettings,
  midias: NativeMediaPart[],
  portas: PortasDoTurno,
): Promise<Array<{ type: "text"; text: string } | NativeMediaPart>> {
  const presentes = new Set(midias.map(tipoDaParte));
  const guia: Array<{ type: "text"; text: string } | NativeMediaPart> = [];
  for (const tipo of TIPOS_DE_MIDIA) {
    const cfg = settings[tipo];
    if (!cfg || !cfg.ativo || !presentes.has(tipo)) continue;
    const instr = cfg.instrucao.trim();
    if (instr) guia.push({ type: "text", text: `## Como ler ${NOME_DO_TIPO[tipo]}\nInstrução do dono: ${instr}` });
    if (cfg.exemplo_path) {
      const ex = await portas.exemplo(orgId, agente, tipo, cfg.exemplo_path);
      if (ex) {
        guia.push({
          type: "text",
          text: `EXEMPLO de referência de ${NOME_DO_TIPO[tipo]} (modelo do dono — NÃO é arquivo da conversa e não deve gerar ação):`,
        });
        guia.push(ex);
      }
    }
  }
  return [...guia, { type: "text", text: "## ARQUIVOS RECEBIDOS NA CONVERSA (estes são os que você analisa):" }, ...midias];
}

function micros(costCents: number | null): number | null {
  return costCents === null || !Number.isFinite(costCents) ? null : Math.round(costCents * 10_000);
}

export async function executarTurnoDoAgenteDoSistema(
  job: JobRow,
  portas: PortasDoTurno,
  agora: Date = new Date(),
): Promise<void> {
  const orgId = job.organization_id;
  const contactId = job.contact_id;
  if (contactId === null) throw new Error("system_agent_turn sem contact_id — o CHECK da fila deveria impedir");
  const payload = systemAgentTurnPayloadSchema.parse(job.payload);

  const base = {
    organization_id: orgId,
    system_agent_id: payload.system_agent_id,
    contact_id: contactId,
    conversation_id: payload.conversation_id,
    job_id: job.id,
  };
  const pulo = (outcome: DesfechoDoAgente, lead_id: string | null = null): Promise<void> =>
    portas.registrar({
      ...base,
      lead_id,
      outcome,
      actions: [],
      reason: null,
      input_tokens: null,
      output_tokens: null,
      cost_usd_micros: null,
    });

  // 1. A config é RELIDA: pode ter mudado durante o debounce.
  const lido = await portas.agente(orgId, payload.system_agent_id);
  if (!lido || !lido.enabled) return pulo("pulado:desligado");
  // Rodada retroativa ("Verificar negócios anteriores"): só as ações escolhidas
  // na tela, e nunca uma que o agente não tem ligada. Agente de atendimento já
  // chega aqui como inexistente (porta `agente`), então é pulado.
  const agente: AgenteDoTurno =
    payload.modo === "retroativo"
      ? { ...lido, permissions: permissoesDaRodadaRetroativa(lido.permissions, payload.acoes) }
      : lido;

  // 2. Limite diário, no fuso da organização.
  const fuso = await portas.fuso(orgId);
  const hoje = await portas.execucoesDesde(orgId, agente.id, inicioDoDia(agora, fuso));
  if (!dentroDoLimite(hoje, agente.daily_run_limit)) return pulo("pulado:limite_diario");

  // 3. Lead ativo num funil do agente.
  const lead = agente.pipeline_ids.length === 0 ? null : await portas.leadAtivo(orgId, contactId, agente.pipeline_ids);
  if (!lead) return pulo("pulado:sem_lead");

  const acoes: AcaoDoTurno[] = [];
  let cleanup: (() => Promise<void>) | null = null;
  try {
    // 4. Contexto.
    const [etapas, mensagens, atividades] = await Promise.all([
      portas.etapas(orgId, agente.pipeline_ids),
      portas.mensagens(orgId, payload.conversation_id, LIMITE_DE_MENSAGENS),
      portas.atividadesRecentes(orgId, lead.id, new Date(agora.getTime() - JANELA_MUDANCA_HUMANA_MS)),
    ]);
    // `read_media` é a chave mestra: desligada, nenhuma mídia e nenhum exemplo.
    const settings = normalizarMediaSettings(agente.media_settings);
    const vistas = filtrarMidiaPorOrigem(mensagens, settings, {
      readMedia: agente.read_media,
      acordouId: payload.message_id,
    });
    let midias: NativeMediaPart[] = [];
    if (agente.read_media) {
      const escolha = await portas.resolverModelo(orgId, agente);
      midias = escolha ? await portas.midia(orgId, agente, vistas, escolha) : [];
    }
    // Produtos: o catálogo decide se a ação existe; os itens atuais entram no briefing.
    const catalogo = agente.permissions.produtos && portas.catalogo ? await portas.catalogo(orgId) : null;
    const comProdutos = catalogo !== null && catalogo.length > 0;
    // Produto padrão só vale se ainda está no catálogo ativo agora; senão, o item sem equivalente é ignorado como antes.
    const padraoId = agente.permissions.produtos_padrao_id;
    const padrao = comProdutos && padraoId ? catalogo.find((p) => p.id === padraoId) : undefined;
    let produtosAtuais: ProdutosDoNegocioNoTurno | null = null;
    if (comProdutos && portas.produtosDoNegocio) {
      try {
        produtosAtuais = await portas.produtosDoNegocio(orgId, lead.id);
      } catch {
        produtosAtuais = null;
      }
    }
    const briefing = montarBriefing({
      agoraBlock: renderAgora(agora, fuso ?? "America/Sao_Paulo"),
      lead,
      etapas,
      mensagens: vistas,
      contactId,
      conversationId: payload.conversation_id,
      produtos: produtosAtuais,
    });
    const messages: ModelMessage[] =
      midias.length === 0
        ? [{ role: "user", content: briefing }]
        : [
            {
              role: "user",
              content: [{ type: "text", text: briefing }, ...(await montarConteudoDeMidia(orgId, agente, settings, midias, portas))],
            },
          ];

    // 5. Ferramentas: catálogo filtrado + locais, tudo por `montarConjunto`.
    const mcp = await portas.ferramentasMcp(
      orgId,
      agente,
      { jobId: job.id, contactId, conversationId: payload.conversation_id },
      idsDoCatalogo(agente.permissions),
    );
    cleanup = mcp?.cleanup ?? null;
    const leuMidia = midias.length > 0;
    const locais = ferramentasLocais(
      portas.locais({ orgId, agente, lead, contactId, conversationId: payload.conversation_id, jobId: job.id }),
      comProdutos && catalogo
        ? {
            catalogo,
            fonte: agente.permissions.produtos_fonte,
            leuMidia,
            ...(padrao ? { padrao: { id: padrao.id, nome: padrao.nome } } : {}),
          }
        : undefined,
    );
    const tools = montarConjunto(mcp?.tools ?? {}, locais, {
      agente: { pipeline_ids: agente.pipeline_ids, permissions: agente.permissions },
      leadId: lead.id,
      contactId,
      conversationId: payload.conversation_id,
      etapas,
      atividades,
      agora,
      acoes,
      leuMidia,
    });

    // 6. Modelo.
    const saida = await portas.modelo({
      orgId,
      agente,
      jobId: job.id,
      contactId,
      system: montarSystem(agente, { produtos: comProdutos, ...(padrao ? { padraoNome: padrao.nome } : {}) }),
      messages,
      tools,
    });

    const feitas = acoes.filter((a) => a.status === "feita");
    const soRecusaHumana =
      feitas.length === 0 && acoes.length > 0 && acoes.every((a) => a.motivo === "mudanca_humana_recente");
    const outcome: DesfechoDoAgente =
      feitas.length > 0 ? "agiu" : soRecusaHumana ? "pulado:mudanca_humana_recente" : "nada_a_fazer";
    await portas.registrar({
      ...base,
      lead_id: lead.id,
      outcome,
      actions: acoes,
      reason: saida.texto.trim().slice(0, LIMITE_DA_RAZAO) || null,
      input_tokens: saida.inputTokens,
      output_tokens: saida.outputTokens,
      cost_usd_micros: micros(saida.costCents),
    });

    if (outcome === "agiu") {
      const resumo = feitas.map((a) => a.resumo).join("; ").slice(0, 400);
      await portas.atividade(orgId, contactId, agente.id, job.id, `Agente do sistema: ${resumo}`);
    }
  } catch (err) {
    if (err instanceof LlmBudgetExceededError) {
      // O teto pode estourar num passo DEPOIS de uma escrita: o que já foi feito
      // fica registrado, e escrita feita é `agiu`.
      const feitas = acoes.filter((a) => a.status === "feita");
      if (acoes.length === 0) return pulo("pulado:orcamento", lead.id);
      await portas.registrar({
        ...base,
        lead_id: lead.id,
        outcome: feitas.length > 0 ? "agiu" : "pulado:orcamento",
        actions: acoes,
        reason: null,
        input_tokens: null,
        output_tokens: null,
        cost_usd_micros: null,
      });
      if (feitas.length > 0) {
        const resumo = feitas.map((a) => a.resumo).join("; ").slice(0, 400);
        await portas.atividade(orgId, contactId, agente.id, job.id, `Agente do sistema: ${resumo}`);
      }
      return;
    }
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    // Escrita já feita nesta tentativa: re-tentar repetiria nota, tarefa e
    // aviso. O turno fecha como `agiu`, com o erro na razão, e NÃO relança.
    const feitas = acoes.filter((a) => a.status === "feita");
    if (feitas.length > 0) {
      await portas.registrar({
        ...base,
        lead_id: lead.id,
        outcome: "agiu",
        actions: acoes,
        reason: `Interrompido depois de agir — ${msg}`.slice(0, 300),
        input_tokens: null,
        output_tokens: null,
        cost_usd_micros: null,
      });
      const resumo = feitas.map((a) => a.resumo).join("; ").slice(0, 400);
      await portas.atividade(orgId, contactId, agente.id, job.id, `Agente do sistema: ${resumo}`);
      return;
    }
    // Nada escrito: a re-tentativa da fila é segura.
    await portas.registrar({
      ...base,
      lead_id: lead.id,
      outcome: "erro",
      actions: acoes,
      reason: msg.slice(0, 300),
      input_tokens: null,
      output_tokens: null,
      cost_usd_micros: null,
    });
    throw err;
  } finally {
    if (cleanup) await cleanup();
  }
}

/** Grava uma execução. Só o servidor escreve em `system_agent_runs`. */
export async function registrarExecucao(pool: Pick<pg.Pool, "query">, run: ExecucaoDoAgente): Promise<void> {
  await pool.query(
    `insert into system_agent_runs
       (organization_id, system_agent_id, contact_id, lead_id, conversation_id, job_id,
        outcome, actions, reason, input_tokens, output_tokens, cost_usd_micros)
     values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)`,
    [
      run.organization_id,
      run.system_agent_id,
      run.contact_id,
      run.lead_id,
      uuidOuNull(run.conversation_id),
      uuidOuNull(run.job_id),
      run.outcome,
      JSON.stringify(run.actions),
      run.reason,
      run.input_tokens,
      run.output_tokens,
      run.cost_usd_micros,
    ],
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidOuNull(v: string | null): string | null {
  return v !== null && UUID.test(v) ? v : null;
}

function atorDaAtividade(kind: string | null): AtividadeRecente["ator"] {
  if (kind === "user") return "usuario";
  if (kind === "ai") return "agente";
  if (kind === null) return null;
  return "sistema";
}

/** As portas de produção: pool + admin client do motor. */
export function criarPortasDoTurno(pool: pg.Pool, deps: InboundTurnDeps): PortasDoTurno {
  const log = deps.log;
  const credencial = async (orgId: string, id: string | null): Promise<string | null> => {
    if (!id) return null;
    const { rows } = await pool.query<{ provider: string }>(
      "select provider from ai_provider_credentials where organization_id = $1 and id = $2",
      [orgId, id],
    );
    return rows[0]?.provider ?? null;
  };

  return {
    async agente(orgId, id) {
      const ler = (extra: string) =>
        pool.query<AgenteDoTurno & { permissions: unknown; media_settings?: unknown; kind?: string | null }>(
          `select id, name, enabled, instructions, credential_id, model, pipeline_ids, permissions,
                  read_media, daily_run_limit, created_by${extra}
             from system_agents where organization_id = $1 and id = $2`,
          [orgId, id],
        );
      // Banco sem a 9139 (`usa_ia_padrao`), sem a 9135 (`kind`) ou sem a 9133 (`media_settings`): lê sem a coluna ausente.
      let rows: (AgenteDoTurno & { permissions: unknown; media_settings?: unknown; kind?: string | null })[] = [];
      const tentativas = [", media_settings, kind, usa_ia_padrao", ", media_settings, kind", ", media_settings", ""];
      for (let i = 0; i < tentativas.length; i++) {
        try {
          ({ rows } = await ler(tentativas[i]!));
          break;
        } catch (err) {
          if ((err as { code?: string } | null)?.code !== "42703" || i === tentativas.length - 1) throw err;
        }
      }
      const r = rows[0];
      // Agente de atendimento só avalia (modo `avaliacao`): turno padrão o trata como inexistente.
      if (r && r.kind != null && r.kind !== "padrao") return null;
      return r
        ? {
            ...r,
            pipeline_ids: r.pipeline_ids ?? [],
            permissions: normalizarPermissoes(r.permissions),
            media_settings: normalizarMediaSettings(r.media_settings),
          }
        : null;
    },
    fuso: (orgId) => fusoDaOrganizacao(pool, orgId, log),
    async execucoesDesde(orgId, agentId, desde) {
      const { rows } = await pool.query<{ n: string }>(
        `select count(*)::text as n from system_agent_runs
          where organization_id = $1 and system_agent_id = $2 and created_at >= $3
            and outcome = any($4::text[])`,
        [orgId, agentId, desde.toISOString(), [...DESFECHOS_QUE_CONTAM_NO_LIMITE]],
      );
      return Number(rows[0]?.n ?? 0);
    },
    async leadAtivo(orgId, contactId, pipelineIds) {
      const { rows } = await pool.query<LeadCandidate & { stage_id: string; title: string | null; tags: string[] | null; custom_fields: Record<string, unknown> | null }>(
        `select l.id, l.organization_id, l.pipeline_id, l.status, l.last_activity_at, l.created_at,
                l.stage_id, l.title, l.tags, l.custom_fields
           from crm_leads l
          where l.organization_id = $1 and l.contact_id = $2 and l.pipeline_id = any($3::uuid[])`,
        [orgId, contactId, pipelineIds],
      );
      const alvo = resolveActiveLeadForContact(rows);
      if (!alvo.routed) return null;
      const r = rows.find((x) => x.id === alvo.leadId);
      return r
        ? { id: r.id, pipeline_id: r.pipeline_id, stage_id: r.stage_id, title: r.title, tags: r.tags ?? [], custom_fields: r.custom_fields ?? {} }
        : null;
    },
    async etapas(orgId, pipelineIds) {
      const { rows } = await pool.query<{ id: string; name: string; pipeline_id: string; is_won: boolean; is_lost: boolean }>(
        `select id, name, pipeline_id, is_won, is_lost from crm_stages
          where organization_id = $1 and pipeline_id = any($2::uuid[]) and is_archived = false
          order by pipeline_id, position`,
        [orgId, pipelineIds],
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        pipeline_id: r.pipeline_id,
        kind: r.is_won ? ("won" as const) : r.is_lost ? ("lost" as const) : ("open" as const),
      }));
    },
    async mensagens(orgId, conversationId, limite) {
      const { rows } = await pool.query<{
        id: string;
        direction: "inbound" | "outbound";
        type: string;
        body: string | null;
        media_url: string | null;
        media_storage_path: string | null;
        media_mime: string | null;
        media_derived_text: string | null;
        sent_at: Date | string;
      }>(
        `select id, direction, type, body, media_url, media_storage_path, media_mime, media_derived_text, sent_at
           from messages
          where organization_id = $1 and conversation_id = $2 and direction in ('inbound','outbound')
          order by sent_at desc, id desc
          limit $3`,
        [orgId, conversationId, limite],
      );
      return rows.reverse().map((r) => ({
        id: r.id,
        legenda: r.body,
        direction: r.direction,
        body: corpoDaMensagem(r),
        sent_at: new Date(r.sent_at).toISOString(),
        type: r.type,
        media_storage_path: r.media_storage_path,
        media_mime: r.media_mime,
      }));
    },
    async atividadesRecentes(orgId, leadId, desde) {
      // Etapa: `stage_changed`. Etiqueta: a edição humana grava `lead_edited`
      // com `payload.fields` contendo "tags" (app/api/v1/leads/_handler.ts).
      const { rows } = await pool.query<{ type: string; actor_kind: string | null; performed_at: Date | string }>(
        `select type, actor_kind, performed_at from crm_lead_activities
          where organization_id = $1 and lead_id = $2 and performed_at >= $3
            and (type = 'stage_changed' or (type = 'lead_edited' and payload->'fields' ? 'tags'))`,
        [orgId, leadId, desde.toISOString()],
      );
      return rows.map((r) => ({
        tipo: r.type === "stage_changed" ? ("etapa" as const) : ("etiqueta" as const),
        ator: atorDaAtividade(r.actor_kind),
        em: new Date(r.performed_at).toISOString(),
      }));
    },
    async resolverModelo(orgId, agente) {
      try {
        if (agente.usa_ia_padrao === true) {
          // A mídia segue o par da instalação; sem ele, o próprio turno será recusado no seam.
          return await lerIaPadraoPeloPool(pool);
        }
        const provider = agente.credential_id ? await credencial(orgId, agente.credential_id) : null;
        const override = agente.credential_id
          ? { ...(provider ? { provider } : {}), credentialId: agente.credential_id }
          : undefined;
        const cfg = await resolveOrgLlmConfig(pool, deps.llmCfg, orgId, override);
        const model = agente.model ?? cfg.defaultModel;
        if (!model) {
          log.info("agente do sistema: sem modelo resolvido — mídia não anexada", { system_agent_id: agente.id });
          return null;
        }
        return { provider: cfg.provider, model };
      } catch (err) {
        log.warn("agente do sistema: provedor não resolvido — mídia não anexada", {
          error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
        });
        return null;
      }
    },
    async midia(_orgId, _agente, mensagens, escolha) {
      return buildNativeMediaParts({
        messages: mensagens,
        provider: escolha.provider,
        model: escolha.model,
        multimodalInput: true,
        admin: deps.crmCfg.supabase,
        maxItems: LIMITE_DE_MIDIAS,
        recentesDaJanela: true,
        incluirSaida: true,
      });
    },
    async exemplo(orgId, agente, tipo, path) {
      // O caminho é gravável pelo PATCH: só lê dentro da pasta do próprio agente.
      if (!exemploPertenceAoAgente(path, orgId, agente.id)) {
        log.warn("agente do sistema: exemplo fora da pasta do agente — ignorado", { system_agent_id: agente.id, tipo });
        return null;
      }
      try {
        const dl = await deps.crmCfg.supabase.storage.from(BUCKET_DO_EXEMPLO).download(path);
        if (dl.error || !dl.data) throw new Error(dl.error?.message ?? "sem dados");
        const bytes = Buffer.from(await dl.data.arrayBuffer());
        const mime = mimeDosBytes(bytes);
        const casa = tipo === "foto" ? mime?.startsWith("image/") === true : mime === "application/pdf";
        if (!mime || !casa || bytes.byteLength > EXEMPLO_MAX_BYTES) throw new Error("exemplo inválido");
        return { type: "file", data: bytes, mediaType: mime };
      } catch (err) {
        log.warn("agente do sistema: exemplo não carregou — segue sem ele", {
          system_agent_id: agente.id,
          tipo,
          error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
        });
        return null;
      }
    },
    async ferramentasMcp(orgId, agente, ids, toolIds) {
      const cfg = {
        agentId: agente.id,
        versionId: agente.id,
        agentName: agente.name,
        toolIds,
        pipelineIds: agente.pipeline_ids,
        proposalAiDraftEnabled: false,
        followup: undefined,
        mcpExternoNoAtendimento: false,
        versionCreatedBy: null,
        agentCreatedBy: agente.created_by ?? null,
      } as unknown as PublishedAgentConfig;
      const r = await buildMcpTurnTools(
        deps.crmCfg,
        { organizationId: orgId, jobId: ids.jobId, contactId: ids.contactId, conversationId: ids.conversationId },
        cfg,
        log,
        { readOnly: false, semAgenteDeIa: true },
      );
      return r ? { tools: r.tools, cleanup: r.cleanup } : null;
    },
    async produtosDoNegocio(orgId, leadId) {
      const [{ rows: itens }, { rows: leads }] = await Promise.all([
        pool.query<{ nome: string; quantidade: string | number; preco_unit_cents: string | number | null }>(
          `select nome, quantidade, preco_unit_cents from crm_lead_products
            where organization_id = $1 and lead_id = $2 order by created_at limit 50`,
          [orgId, leadId],
        ),
        pool.query<{ value_cents: string | number | null }>(
          "select value_cents from crm_leads where organization_id = $1 and id = $2",
          [orgId, leadId],
        ),
      ]);
      const v = leads[0]?.value_cents;
      return {
        valor_cents: v === null || v === undefined ? null : Number(v),
        itens: itens.map((i) => ({
          nome: i.nome,
          quantidade: Number(i.quantidade),
          preco_unit_cents: i.preco_unit_cents === null ? null : Number(i.preco_unit_cents),
        })),
      };
    },
    async catalogo(orgId) {
      try {
        const { rows } = await pool.query<{ id: string; nome: string; preco_cents: string | number; tipo_de_preco: string | null }>(
          `select id, nome, preco_cents, tipo_de_preco from catalog_products
            where organization_id = $1 and ativo = true
            order by nome limit $2`,
          [orgId, LIMITE_DO_CATALOGO_NO_PROMPT],
        );
        return rows.map((r) => ({
          id: r.id,
          nome: r.nome,
          preco_cents: Number(r.preco_cents),
          tipo_de_preco: r.tipo_de_preco === "orcamento" ? ("orcamento" as const) : ("fixo" as const),
        }));
      } catch (err) {
        // Banco sem catálogo/tipo de preço: sem ferramenta, o turno segue.
        log.warn("system_agent.catalogo_indisponivel", { err: String(err) });
        return [];
      }
    },
    locais({ orgId, agente, lead, contactId, conversationId }) {
      async function registrarNota(texto: string): Promise<void> {
        const row = buildLeadActivityRow({
          organizationId: orgId,
          leadId: lead.id,
          contactId,
          type: "note",
          sourceModule: "agente-do-sistema",
          sourceId: agente.id,
          actor: { type: "ai_agent", id: agente.id, role: "ai_operator" },
          reason: texto,
          payload: { system_agent_id: agente.id },
        });
        await pool.query(
          `insert into crm_lead_activities
             (organization_id, lead_id, contact_id, type, source_module, source_id, actor_kind,
              actor_agent_id, performed_by_user_id, reason, evidence, payload)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb)`,
          [
            row.organization_id,
            row.lead_id,
            row.contact_id,
            row.type,
            row.source_module,
            row.source_id,
            row.actor_kind,
            row.actor_agent_id,
            row.performed_by_user_id,
            row.reason,
            row.evidence === null ? null : JSON.stringify(row.evidence),
            JSON.stringify(row.payload),
          ],
        );
      }
      return {
        nota: registrarNota,
        async produtos(pedidosDoCatalogo, semCatalogo) {
          // Item sem equivalente: UMA linha no produto padrão (só se ainda ativo — a consulta abaixo filtra `ativo`).
          const padraoId = agente.permissions.produtos_padrao_id;
          const { pedidos, nomes: nomesSemCatalogo } = montarPedidos(pedidosDoCatalogo, padraoId, semCatalogo);
          const colapsado = nomesSemCatalogo.length > 0 && padraoId ? { padraoId, nomes: nomesSemCatalogo } : null;
          const client = await pool.connect();
          try {
            await client.query("begin");
            // Trava o negócio: duas rodadas simultâneas não duplicam item.
            const { rows: leads } = await client.query<{ value_cents: string | number | null }>(
              "select value_cents from crm_leads where organization_id = $1 and id = $2 for update",
              [orgId, lead.id],
            );
            if (leads.length === 0) {
              await client.query("rollback");
              return { ok: false, adicionados: 0, ja_no_negocio: 0, ignorados: [], valor_atualizado: false, erro: "negocio_nao_encontrado" };
            }
            const ids = [...new Set(pedidos.map((p) => p.product_id))];
            const { rows: produtos } = await client.query<{ id: string; nome: string; preco_cents: string | number; tipo_de_preco: string | null }>(
              `select id, nome, preco_cents, tipo_de_preco from catalog_products
                where organization_id = $1 and ativo = true and id = any($2::uuid[])`,
              [orgId, ids],
            );
            const { rows: existentes } = await client.query<{
              product_id: string | null;
              quantidade: string | number;
              preco_unit_cents: string | number | null;
              desconto_cents: string | number;
              vendido: boolean;
            }>(
              `select product_id, quantidade, preco_unit_cents, desconto_cents, vendido
                 from crm_lead_products where organization_id = $1 and lead_id = $2`,
              [orgId, lead.id],
            );
            const valor = leads[0]!.value_cents;
            const plano = planejarProdutos({
              pedidos,
              catalogo: produtos.map((p) => ({
                id: p.id,
                nome: p.nome,
                preco_cents: Number(p.preco_cents),
                tipo_de_preco: p.tipo_de_preco === "orcamento" ? ("orcamento" as const) : ("fixo" as const),
              })),
              existentes: existentes.map(
                (e): ItemExistente => ({
                  product_id: e.product_id,
                  quantidade: Number(e.quantidade),
                  preco_unit_cents: e.preco_unit_cents === null ? null : Number(e.preco_unit_cents),
                  desconto_cents: Number(e.desconto_cents),
                  vendido: e.vendido,
                }),
              ),
              valorAtualCents: valor === null ? null : Number(valor),
            });
            for (const n of plano.novos) {
              await client.query(
                `insert into crm_lead_products
                   (organization_id, lead_id, product_id, nome, tipo_de_preco, quantidade, preco_unit_cents)
                 values ($1,$2,$3,$4,$5,$6,$7)`,
                [orgId, lead.id, n.product_id, n.nome, n.tipo_de_preco, n.quantidade, n.preco_unit_cents],
              );
            }
            if (plano.novoValorCents !== null) {
              await client.query("update crm_leads set value_cents = $3 where organization_id = $1 and id = $2", [
                orgId,
                lead.id,
                plano.novoValorCents,
              ]);
            }
            await client.query("commit");
            const lancado = colapsado ? plano.novos.find((n) => n.product_id === colapsado.padraoId) : undefined;
            if (colapsado && lancado) {
              // Depois do commit: a nota é rastro, e falhar nela não desfaz o que já foi gravado.
              await registrarNota(notaDeSemCatalogo(lancado.nome, colapsado.nomes)).catch((err) =>
                log.warn("system_agent.nota_sem_catalogo_falhou", { err: String(err) }),
              );
            }
            return {
              ok: true,
              adicionados: plano.novos.length,
              ja_no_negocio: plano.jaNoNegocio.length,
              ignorados: plano.ignorados,
              valor_atualizado: plano.novoValorCents !== null,
            };
          } catch (err) {
            await client.query("rollback").catch(() => {});
            log.warn("system_agent.produtos_falhou", { err: String(err) });
            return { ok: false, adicionados: 0, ja_no_negocio: 0, ignorados: [], valor_atualizado: false, erro: "falha_ao_gravar" };
          } finally {
            client.release();
          }
        },
        async tarefa(p) {
          const [{ criarTarefaInterna }, { portaDaAplicacao }] = await Promise.all([
            import("@/lib/tarefas/criar-tarefa"),
            import("@/lib/db"),
          ]);
          const r = await criarTarefaInterna(portaDaAplicacao(), {
            organizationId: orgId,
            titulo: p.titulo,
            venceEmDias: p.vence_em_dias,
            atribuirA: "dono_do_lead",
            prioridade: p.prioridade,
            leadId: lead.id,
            contactId,
            descricao: `Agente do sistema: ${agente.name}`,
            origem: `system_agent:${agente.id}`,
          });
          return r.ok ? { ok: true } : { ok: false, erro: r.codigo };
        },
        async aviso(p) {
          // `system_agent_alert` não está no CHECK de agent_inbox_items.kind;
          // reusa `jev_pedido_de_humano` ("avisar a equipe" sobre a conversa).
          await insertInboxItem(
            pool,
            orgId,
            {
              kind: "jev_pedido_de_humano",
              severity: "info",
              title: p.titulo,
              ...(p.corpo ? { body: p.corpo } : {}),
              refKind: "conversation",
              refId: conversationId,
            },
            "kind_e_ref",
          );
        },
      };
    },
    async modelo({ orgId, agente, jobId, contactId, system, messages, tools }) {
      const provider = await credencial(orgId, agente.credential_id);
      const saida = await runModelCall(
        pool,
        deps.llmCfg,
        {
          tenantId: orgId,
          leadId: contactId,
          jobId,
          purpose: "system_agent_turn",
          system,
          messages,
          tools,
          maxSteps: MAX_STEPS,
          ...(agente.model ? { model: agente.model } : {}),
          ...(agente.usa_ia_padrao === true
            ? // Provider/modelo/chave saem da IA padrão da instalação, no seam (9139).
              { llmOverride: { iaPadrao: true } }
            : agente.credential_id && provider
              ? { llmOverride: { provider, credentialId: agente.credential_id } }
              : {}),
        },
        { ...(deps.registry !== undefined ? { registry: deps.registry } : {}), log },
      );
      return {
        texto: saida.result.text ?? "",
        inputTokens: saida.usage.inputTokens,
        outputTokens: saida.usage.outputTokens,
        costCents: saida.costCents,
      };
    },
    registrar: (run) => registrarExecucao(pool, run),
    async atividade(orgId, contactId, agentId, jobId, resumo) {
      try {
        await emitAgentActivityForContact({
          pool,
          organizationId: orgId,
          contactId,
          type: "ai_turn",
          sourceModule: "agente-do-sistema",
          sourceId: jobId,
          reason: resumo,
          payload: { system_agent_id: agentId },
        });
      } catch (err) {
        log.warn("atividade do agente do sistema não foi emitida", {
          error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
        });
      }
    },
  };
}

export function createSystemAgentTurnHandler(deps: InboundTurnDeps) {
  return async function handleSystemAgentTurn(job: JobRow, pool: pg.Pool, ctx: { workerId: string }): Promise<void> {
    void ctx;
    const log = withFields(deps.log, { job_id: job.id, tenant_id: job.organization_id });
    const bruto = job.payload as { modo?: unknown } | null;
    if (bruto?.modo === "avaliacao") {
      // Agente de atendimento: só avalia e grava; nunca age sobre o CRM.
      const [{ executarAvaliacao }, { criarPortasDaAvaliacao }] = await Promise.all([
        import("@/lib/avaliacao-atendimento/executar"),
        import("@/lib/avaliacao-atendimento/portas"),
      ]);
      const p = z
        .object({ system_agent_id: z.string().uuid(), conversation_id: z.string().uuid() })
        .parse(job.payload);
      await executarAvaliacao(
        criarPortasDaAvaliacao(pool, { ...deps, log }),
        { id: job.id, organization_id: job.organization_id, payload: { ...p, modo: "avaliacao" } },
        deps.clock?.() ?? new Date(),
      );
      return;
    }
    await executarTurnoDoAgenteDoSistema(job, criarPortasDoTurno(pool, { ...deps, log }), deps.clock?.() ?? new Date());
  };
}
