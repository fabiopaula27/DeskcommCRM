/**
 * Avaliação do atendimento — o que o cron `avaliar-atendimento` faz.
 *
 * O agente do sistema NUNCA fala com o cliente. Aqui ele só LÊ uma conversa
 * parada, dá uma nota de 0 a 10 ao atendimento e deixa um comentário curto
 * (o que foi bem / o que melhorar) como nota na linha do tempo do lead. Cada
 * avaliação é uma linha `outcome='avaliacao'` em `system_agent_runs`.
 *
 * Reusa as PORTAS do turno (`criarPortasDoTurno`): a mesma resolução de
 * credencial/modelo, o mesmo gate de orçamento (`runModelCall`), a mesma
 * contagem do limite diário e a mesma escrita de nota que a permissão
 * "Escrever nota" usa. Nada de lógica de provedor duplicada.
 *
 * Quando uma conversa volta a ser avaliada: só depois de mensagem NOVA. A trava
 * é "existe run `avaliacao` (ou `erro` de avaliação inválida) posterior à última
 * mensagem" — a avaliação que o modelo devolveu torta também fecha a conversa
 * até a próxima mensagem, senão o cron pagaria o modelo a cada 10 minutos.
 */
import type pg from "pg";
import { z } from "zod";

import { dentroDoLimite, inicioDoDia } from "@/lib/agente-do-sistema/regras";
import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/run-model-call";
import { corpoDaMensagem } from "@/lib/agent-engine/edge/crm/get-lead-context";
import type { AcaoDeAvaliacao, ExecucaoDoAgente, PortasDoTurno } from "@/lib/agent-engine/agent/system-agent-turn";

/** Conversas avaliadas por agente numa rodada (10 min) — o resto fica para a próxima. */
export const MAX_AVALIACOES_POR_AGENTE = 5;
/** Conversa parada há mais que isto (a partir da última mensagem) não é avaliada. */
export const JANELA_DE_AVALIACAO_DIAS = 30;
export const MENSAGENS_NA_AVALIACAO = 30;
export const MOTIVO_AVALIACAO_INVALIDA = "avaliacao_invalida";
export const MOTIVO_AVALIACAO_SEM_LEAD = "avaliacao_sem_lead";
export const MOTIVO_AVALIACAO_VAZIA = "avaliacao_vazia";
export const MOTIVO_AVALIACAO_FALHOU = "avaliacao_falhou";
/**
 * Run `erro` com um destes motivos FECHA a conversa até a próxima mensagem:
 * sem isso, a que não rende avaliação seria reescolhida a cada rodada e
 * ocuparia as vagas das mais antigas.
 */
export const MOTIVOS_QUE_FECHAM_A_AVALIACAO = [
  MOTIVO_AVALIACAO_INVALIDA,
  MOTIVO_AVALIACAO_SEM_LEAD,
  MOTIVO_AVALIACAO_VAZIA,
  MOTIVO_AVALIACAO_FALHOU,
] as const;
/** Mensagem que conta para "última mensagem" e para a conversa avaliada. */
const FILTRO_DE_MENSAGEM =
  "m.direction in ('inbound','outbound') and m.type <> 'system' and not (m.direction = 'outbound' and m.status in ('failed','queued'))";
const MAX_CARACTERES_POR_MENSAGEM = 600;

export const avaliacaoSchema = z.object({
  nota: z.number().int().min(0).max(10),
  comentario: z.string().trim().min(1).max(600),
});
export type Avaliacao = z.infer<typeof avaliacaoSchema>;

export const SYSTEM_DA_AVALIACAO = [
  "Você avalia a QUALIDADE DO ATENDIMENTO de uma conversa de WhatsApp entre uma empresa (Atendente) e um cliente.",
  "Você nunca fala com o cliente: seu texto é lido só pela equipe.",
  "Considere cordialidade, clareza, rapidez, se a dúvida do cliente foi resolvida e se o próximo passo ficou combinado.",
  "Responda SOMENTE com um objeto JSON, sem texto fora dele e sem markdown:",
  '{"nota": <inteiro de 0 a 10>, "comentario": "<curto: o que foi bem e o que melhorar>"}',
  "O comentário tem no máximo 3 frases, em português, sem repetir dados pessoais do cliente.",
].join("\n");

/** Extrai o JSON da resposta (tolera cerca ```json) e valida. `null` = inválida. */
export function lerAvaliacao(texto: string): Avaliacao | null {
  const bruto = texto.trim();
  const ini = bruto.indexOf("{");
  const fim = bruto.lastIndexOf("}");
  if (ini < 0 || fim <= ini) return null;
  try {
    const r = avaliacaoSchema.safeParse(JSON.parse(bruto.slice(ini, fim + 1)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export function montarConversaParaAvaliar(
  mensagens: Array<{ direction: "inbound" | "outbound"; body: string }>,
): string {
  return mensagens
    .map((m) => `${m.direction === "inbound" ? "Cliente" : "Atendente"}: ${m.body.slice(0, MAX_CARACTERES_POR_MENSAGEM)}`)
    .join("\n");
}

export function textoDaNota(a: Avaliacao): string {
  return `Avaliação do atendimento: nota ${a.nota}/10. ${a.comentario}`;
}

export interface AgenteParaAvaliar {
  id: string;
  organization_id: string;
  evaluate_after_minutes: number;
}

export interface ConversaParaAvaliar {
  conversation_id: string;
  contact_id: string;
  atendente_id: string | null;
}

export interface RodadaDaAvaliacao {
  /** `true` quando o banco não tem a migration 9133 — rodada sem efeito. */
  sem_schema: boolean;
  agentes: number;
  avaliadas: number;
  invalidas: number;
  falhas: number;
  /** Agentes que pararam a rodada por `daily_run_limit` ou orçamento. */
  limitados: number;
}

const vazia = (): RodadaDaAvaliacao => ({ sem_schema: false, agentes: 0, avaliadas: 0, invalidas: 0, falhas: 0, limitados: 0 });

function ehColunaInexistente(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === "42703";
}

/** Agentes ligados com a permissão `avaliar`, de organizações operantes. */
export async function agentesParaAvaliar(pool: Pick<pg.Pool, "query">): Promise<AgenteParaAvaliar[]> {
  const { rows } = await pool.query<AgenteParaAvaliar>(
    `select sa.id, sa.organization_id, sa.evaluate_after_minutes
       from system_agents sa
      where sa.enabled = true
        and (sa.permissions->>'avaliar') = 'true'
        and cardinality(sa.pipeline_ids) > 0
        and public.fn_org_operante(sa.organization_id)
      order by sa.created_at, sa.id`,
  );
  return rows;
}

/**
 * Conversas (não grupo) cujo contato tem lead aberto num funil do agente, cuja
 * última mensagem passou do prazo e que ainda não foram avaliadas depois dela.
 * Todas as consultas levam `organization_id`.
 */
export async function conversasParaAvaliar(
  pool: Pick<pg.Pool, "query">,
  agente: AgenteParaAvaliar,
  pipelineIds: string[],
  agora: Date,
  limite: number,
): Promise<ConversaParaAvaliar[]> {
  const corte = new Date(agora.getTime() - agente.evaluate_after_minutes * 60_000);
  const piso = new Date(agora.getTime() - JANELA_DE_AVALIACAO_DIAS * 86_400_000);
  const { rows } = await pool.query<ConversaParaAvaliar>(
    `select c.id as conversation_id, c.contact_id,
            null::uuid as atendente_id
       from conversations c
      cross join lateral (
            select l.id from crm_leads l
             where l.organization_id = c.organization_id and l.contact_id = c.contact_id
               and l.status = 'open' and l.pipeline_id = any($3::uuid[])
             order by l.last_activity_at desc nulls last limit 1) lead
      cross join lateral (
            select max(m.sent_at) as em from messages m
             where m.organization_id = c.organization_id and m.conversation_id = c.id
               and ${FILTRO_DE_MENSAGEM}) ult
      where c.organization_id = $1 and c.is_group = false
        and ult.em is not null and ult.em < $4 and ult.em >= $5
        and not exists (
            select 1 from system_agent_runs r
             where r.organization_id = c.organization_id and r.system_agent_id = $2
               and r.conversation_id = c.id and r.created_at > ult.em
               and (r.outcome = 'avaliacao' or (r.outcome = 'erro' and r.reason = any($7::text[]))))
      order by ult.em desc
      limit $6`,
    [agente.organization_id, agente.id, pipelineIds, corte.toISOString(), piso.toISOString(), limite, [...MOTIVOS_QUE_FECHAM_A_AVALIACAO]],
  );
  return rows;
}

/** Últimas mensagens de verdade da conversa (sem `system`, sem saída que falhou ou ainda não saiu). */
export async function mensagensParaAvaliar(
  pool: Pick<pg.Pool, "query">,
  orgId: string,
  conversationId: string,
  limite: number,
): Promise<Array<{ direction: "inbound" | "outbound"; body: string }>> {
  const { rows } = await pool.query<{
    direction: "inbound" | "outbound";
    type: string;
    body: string | null;
    media_url: string | null;
    media_storage_path: string | null;
    media_derived_text: string | null;
  }>(
    `select m.direction, m.type, m.body, m.media_url, m.media_storage_path, m.media_derived_text
       from messages m
      where m.organization_id = $1 and m.conversation_id = $2 and ${FILTRO_DE_MENSAGEM}
      order by m.sent_at desc, m.id desc
      limit $3`,
    [orgId, conversationId, limite],
  );
  return rows.reverse().map((r) => ({ direction: r.direction, body: corpoDaMensagem(r) }));
}

/** Atendente: o dono da conversa; na falta, o dono do lead já resolvido. */
export async function atendenteDaConversa(
  pool: Pick<pg.Pool, "query">,
  orgId: string,
  conversationId: string,
  leadId: string,
): Promise<string | null> {
  const { rows } = await pool.query<{ atendente_id: string | null }>(
    `select coalesce(c.assigned_to_user_id, l.owner_user_id) as atendente_id
       from conversations c, crm_leads l
      where c.organization_id = $1 and c.id = $2 and l.organization_id = $1 and l.id = $3`,
    [orgId, conversationId, leadId],
  );
  return rows[0]?.atendente_id ?? null;
}

export interface DepsDaAvaliacao {
  pool: Pick<pg.Pool, "query">;
  portas: PortasDoTurno;
  agora?: Date;
  log?: { warn(msg: string, f?: Record<string, unknown>): void; error(msg: string, f?: Record<string, unknown>): void };
  /** Teto por agente nesta rodada; padrão `MAX_AVALIACOES_POR_AGENTE`. */
  maxPorAgente?: number;
}

export async function processarAvaliacoes(deps: DepsDaAvaliacao): Promise<RodadaDaAvaliacao> {
  const { pool, portas, log } = deps;
  const agora = deps.agora ?? new Date();
  const maxPorAgente = deps.maxPorAgente ?? MAX_AVALIACOES_POR_AGENTE;
  const rodada = vazia();

  let candidatos: AgenteParaAvaliar[];
  try {
    candidatos = await agentesParaAvaliar(pool);
  } catch (err) {
    // Banco sem a 9133 (coluna `evaluate_after_minutes`): nada a fazer, nada a auditar.
    if (ehColunaInexistente(err)) return { ...rodada, sem_schema: true };
    throw err;
  }

  for (const cand of candidatos) {
    const orgId = cand.organization_id;
    try {
      const agente = await portas.agente(orgId, cand.id);
      if (!agente || !agente.enabled || !agente.permissions.avaliar || agente.pipeline_ids.length === 0) continue;
      rodada.agentes++;

      const fuso = await portas.fuso(orgId);
      let hoje = await portas.execucoesDesde(orgId, agente.id, inicioDoDia(agora, fuso));
      if (!dentroDoLimite(hoje, agente.daily_run_limit)) {
        rodada.limitados++;
        continue;
      }

      const conversas = await conversasParaAvaliar(pool, cand, agente.pipeline_ids, agora, maxPorAgente);
      for (const conv of conversas) {
        if (!dentroDoLimite(hoje, agente.daily_run_limit)) {
          rodada.limitados++;
          break;
        }
        const base = {
          organization_id: orgId,
          system_agent_id: agente.id,
          contact_id: conv.contact_id,
          lead_id: null as string | null,
          conversation_id: conv.conversation_id,
          job_id: null,
        };
        const fechar = (motivo: string, extra: Partial<ExecucaoDoAgente> = {}) =>
          portas.registrar({
            ...base,
            outcome: "erro",
            actions: [],
            reason: motivo,
            input_tokens: null,
            output_tokens: null,
            cost_usd_micros: null,
            ...extra,
          });

        const lead = await portas.leadAtivo(orgId, conv.contact_id, agente.pipeline_ids);
        if (!lead) {
          await fechar(MOTIVO_AVALIACAO_SEM_LEAD);
          continue;
        }
        base.lead_id = lead.id;
        const mensagens = await mensagensParaAvaliar(pool, orgId, conv.conversation_id, MENSAGENS_NA_AVALIACAO);
        const texto = montarConversaParaAvaliar(mensagens.filter((m) => m.body.trim() !== ""));
        if (texto === "") {
          await fechar(MOTIVO_AVALIACAO_VAZIA, { lead_id: lead.id });
          continue;
        }

        let saida;
        try {
          saida = await portas.modelo({
            orgId,
            agente,
            jobId: null,
            contactId: conv.contact_id,
            purpose: "system_agent_avaliacao",
            system: SYSTEM_DA_AVALIACAO,
            messages: [{ role: "user", content: `Conversa:\n${texto}\n\nAvalie o atendimento.` }],
            tools: {},
          });
        } catch (err) {
          if (err instanceof LlmBudgetExceededError) {
            rodada.limitados++;
            break; // sem orçamento: nenhuma outra conversa deste agente passa
          }
          rodada.falhas++;
          log?.error("avaliar-atendimento: chamada ao modelo falhou", {
            system_agent_id: agente.id,
            error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
          });
          await fechar(MOTIVO_AVALIACAO_FALHOU, { lead_id: lead.id });
          continue;
        }

        const custo = {
          input_tokens: saida.inputTokens,
          output_tokens: saida.outputTokens,
          cost_usd_micros: saida.costCents === null ? null : Math.round(saida.costCents * 10_000),
        };
        const av = lerAvaliacao(saida.texto);
        if (!av) {
          // Sem nota na linha do tempo; o run guarda o custo e fecha a conversa.
          rodada.invalidas++;
          await fechar(MOTIVO_AVALIACAO_INVALIDA, { lead_id: lead.id, ...custo });
          continue;
        }

        const acao: AcaoDeAvaliacao = {
          tipo: "avaliacao",
          nota: av.nota,
          comentario: av.comentario,
          atendente_id: await atendenteDaConversa(pool, orgId, conv.conversation_id, lead.id),
        };
        // ORDEM: o run PRIMEIRO. Se a nota falhar depois, a avaliação se perde
        // (visível no histórico do agente) mas nunca duplica na linha do tempo;
        // o inverso reavaliaria e repetiria a nota a cada rodada com falha no registro.
        await portas.registrar({
          ...base,
          lead_id: lead.id,
          outcome: "avaliacao",
          actions: [acao],
          reason: `Nota ${av.nota}/10: ${av.comentario}`.slice(0, 2000),
          ...custo,
        });
        hoje++;
        rodada.avaliadas++;
        await portas
          .locais({ orgId, agente, lead, contactId: conv.contact_id, conversationId: conv.conversation_id, jobId: "avaliacao" })
          .nota(textoDaNota(av));
      }
    } catch (err) {
      rodada.falhas++;
      log?.error("avaliar-atendimento: agente falhou", {
        system_agent_id: cand.id,
        error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
      });
    }
  }
  return rodada;
}
