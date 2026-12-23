/**
 * Portas de produção do executor da avaliação (`executar.ts`).
 *
 * TODA consulta filtra `organization_id`, que vem da row do job — nunca do
 * payload. O modelo é chamado pelo MESMO caminho do agente do sistema
 * (`runModelCall`: credencial da organização, orçamento e custo), sem
 * ferramentas, e a saída é só texto JSON — quem a saneia é `sanearBruto`.
 */
import type pg from "pg";

import { fusoDaOrganizacao } from "@/lib/agent-engine/agent/fuso-da-org";
import type { InboundTurnDeps } from "@/lib/agent-engine/agent/inbound-turn";
import { registrarExecucao, type ExecucaoDoAgente } from "@/lib/agent-engine/agent/system-agent-turn";
import { insertInboxItem } from "@/lib/agent-engine/db/repository";
import { corpoDaMensagem } from "@/lib/agent-engine/edge/crm/get-lead-context";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";
import { resolveOrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";

import type { PortasDaAvaliacao } from "./executar";

/** Extrai o primeiro objeto JSON do texto; texto sem JSON válido vira `null` (o saneador lida). */
export function extrairJson(texto: string): unknown {
  const ini = texto.indexOf("{");
  const fim = texto.lastIndexOf("}");
  if (ini < 0 || fim <= ini) return null;
  try {
    return JSON.parse(texto.slice(ini, fim + 1));
  } catch {
    return null;
  }
}

/** Banco sem a 9137: depois do primeiro 42703 não tenta mais a coluna (processo inteiro). */
let semConversaEm = false;
/** Só para teste. */
export function __reiniciarDeteccaoDeColunaParaTeste(): void {
  semConversaEm = false;
}

export function criarPortasDaAvaliacao(pool: pg.Pool, deps: InboundTurnDeps): PortasDaAvaliacao {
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
      const { rows } = await pool.query(
        `select id, enabled, kind, instructions, pipeline_ids, daily_run_limit, evaluation_settings
           from system_agents where organization_id = $1 and id = $2`,
        [orgId, id],
      );
      const r = rows[0];
      return r ? { ...r, pipeline_ids: r.pipeline_ids ?? [], instructions: r.instructions ?? "" } : null;
    },
    fuso: (orgId) => fusoDaOrganizacao(pool, orgId, log),
    async execucoesDesde(orgId, agentId, desde) {
      const { rows } = await pool.query<{ n: string }>(
        `select count(*)::text as n from system_agent_runs
          where organization_id = $1 and system_agent_id = $2 and created_at >= $3 and outcome in ('avaliou','erro')`,
        [orgId, agentId, desde.toISOString()],
      );
      return Number(rows[0]?.n ?? 0);
    },
    async mensagens(orgId, conversationId, limite) {
      const { rows } = await pool.query<{
        id: string;
        direction: "inbound" | "outbound";
        type: string;
        body: string | null;
        media_url: string | null;
        media_storage_path: string | null;
        media_derived_text: string | null;
        sent_via: string;
        sent_by_user_id: string | null;
        sent_at: Date | string;
      }>(
        `select id, direction, type, body, media_url, media_storage_path, media_derived_text,
                sent_via, sent_by_user_id, sent_at
           from messages
          where organization_id = $1 and conversation_id = $2 and direction in ('inbound','outbound')
            and type <> 'reaction'
          order by sent_at desc, id desc
          limit $3`,
        [orgId, conversationId, limite],
      );
      return rows.reverse().map((r) => {
        const autor = r.direction === "inbound" ? "cliente" : r.sent_via === "ai" || r.sent_via === "automation" || r.sent_via === "system" ? "ia" : "equipe";
        return {
          id: r.id,
          autor,
          user_id: autor === "equipe" ? r.sent_by_user_id : null,
          criado_em: new Date(r.sent_at).toISOString(),
          texto: corpoDaMensagem(r),
          autor_nome: autor === "cliente" ? "Cliente" : autor === "ia" ? "IA" : "Equipe",
        } as const;
      });
    },
    async leadDaConversa(orgId, conversationId, pipelineIds) {
      const { rows } = await pool.query<LeadCandidate & { contact_id: string }>(
        `select l.id, l.organization_id, l.pipeline_id, l.status, l.last_activity_at, l.created_at, l.contact_id
           from crm_leads l
           join conversations c on c.organization_id = l.organization_id and c.contact_id = l.contact_id
          where c.organization_id = $1 and c.id = $2 and l.pipeline_id = any($3::uuid[])
            and l.status = 'open'`,
        [orgId, conversationId, pipelineIds],
      );
      const alvo = resolveActiveLeadForContact(rows);
      if (!alvo.routed) return null;
      const r = rows.find((x) => x.id === alvo.leadId);
      return r ? { lead_id: r.id, contact_id: r.contact_id } : null;
    },
    async jaAvaliada(orgId, agentId, conversationId, ultimaMensagemEm) {
      const { rows } = await pool.query(
        `select 1 from service_evaluations
          where organization_id = $1 and system_agent_id = $2 and conversation_id = $3
            and ultima_mensagem_em >= $4 limit 1`,
        [orgId, agentId, conversationId, ultimaMensagemEm],
      );
      return rows.length > 0;
    },
    async errosDaConversa(orgId, agentId, conversationId, desde) {
      const { rows } = await pool.query<{ n: string }>(
        `select count(*)::text as n from system_agent_runs
          where organization_id = $1 and system_agent_id = $2 and conversation_id = $3
            and outcome = 'erro' and created_at >= $4`,
        [orgId, agentId, conversationId, desde],
      );
      return Number(rows[0]?.n ?? 0);
    },
    async modelo({ orgId, agente, jobId, contactId, system, prompt }) {
      const { rows } = await pool.query<{ credential_id: string | null; model: string | null }>(
        "select credential_id, model from system_agents where organization_id = $1 and id = $2",
        [orgId, agente.id],
      );
      const credentialId = rows[0]?.credential_id ?? null;
      const modelo = rows[0]?.model ?? null;
      const provider = await credencial(orgId, credentialId);
      const saida = await runModelCall(
        pool,
        deps.llmCfg,
        {
          tenantId: orgId,
          leadId: contactId,
          jobId,
          purpose: "system_agent_turn",
          system,
          messages: [{ role: "user", content: prompt }],
          tools: {},
          maxSteps: 1,
          ...(modelo ? { model: modelo } : {}),
          ...(credentialId && provider ? { llmOverride: { provider, credentialId } } : {}),
        },
        { ...(deps.registry !== undefined ? { registry: deps.registry } : {}), log },
      );
      let usado = modelo;
      if (!usado) {
        try {
          usado = (await resolveOrgLlmConfig(pool, deps.llmCfg, orgId, undefined)).defaultModel ?? null;
        } catch {
          usado = null;
        }
      }
      return {
        objeto: extrairJson(saida.result.text ?? ""),
        inputTokens: saida.usage.inputTokens,
        outputTokens: saida.usage.outputTokens,
        costCents: saida.costCents,
        modelo: usado,
      };
    },
    async gravar(a) {
      const notas = Object.fromEntries(Object.entries(a.calculada.notas_por_perfil).map(([p, v]) => [p, v?.notas ?? {}]));
      const valores = [
          a.organization_id,
          a.system_agent_id,
          a.conversation_id,
          a.lead_id,
          a.contact_id,
          a.user_id,
          a.calculada.tipo_atendimento || null,
          JSON.stringify(a.perfis),
          a.calculada.nota_geral,
          a.calculada.classificacao,
          JSON.stringify({ por_perfil: notas, nota_por_perfil: Object.fromEntries(Object.entries(a.calculada.notas_por_perfil).map(([p, v]) => [p, v?.nota ?? 0])) }),
          JSON.stringify(a.calculada.pontos_positivos),
          JSON.stringify(a.calculada.pontos_negativos),
          JSON.stringify(a.calculada.evidencias),
          JSON.stringify(a.calculada.falhas),
          JSON.stringify(a.calculada.recomendacoes),
          JSON.stringify(a.tempos),
          a.calculada.confianca,
          a.ultima_mensagem_em,
          a.modelo,
      ];
      const colunas =
        "organization_id, system_agent_id, conversation_id, lead_id, contact_id, user_id, tipo_atendimento, " +
        "perfis, nota_geral, classificacao, notas, pontos_positivos, pontos_negativos, evidencias, falhas, " +
        "recomendacoes, tempos, confianca, ultima_mensagem_em, modelo";
      const marcadores =
        "$1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb," +
        "$16::jsonb,$17::jsonb,$18,$19,$20";
      // `conversa_em` (migration 9137) = a última mensagem avaliada, a data que o
      // relatório usa. Banco sem a 9137 (42703): grava sem ela, nunca perde a nota.
      if (!semConversaEm) {
        try {
          const { rows } = await pool.query<{ id: string }>(
            `insert into service_evaluations (${colunas}, conversa_em) values (${marcadores}, $19) returning id`,
            valores,
          );
          return rows[0]!.id;
        } catch (err) {
          if ((err as { code?: string } | null)?.code !== "42703") throw err;
          semConversaEm = true;
        }
      }
      const { rows } = await pool.query<{ id: string }>(
        `insert into service_evaluations (${colunas}) values (${marcadores}) returning id`,
        valores,
      );
      return rows[0]!.id;
    },
    async aviso(orgId, leadId, titulo, corpo) {
      await insertInboxItem(
        pool,
        orgId,
        { kind: "other", severity: "warn", title: titulo, ...(corpo ? { body: corpo } : {}), refKind: "lead", refId: leadId },
        "kind_ref_e_titulo",
      );
    },
    registrar: (run) => registrarExecucao(pool, { ...run, actions: [], outcome: run.outcome as ExecucaoDoAgente["outcome"] }),
  };
}
