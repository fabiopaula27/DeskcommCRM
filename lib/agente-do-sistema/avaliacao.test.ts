import { describe, expect, it, vi } from "vitest";

import { PERMISSOES_PADRAO } from "@/lib/agente-do-sistema/config";
import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/run-model-call";
import type { AgenteDoTurno, ExecucaoDoAgente, PortasDoTurno } from "@/lib/agent-engine/agent/system-agent-turn";

import {
  conversasParaAvaliar,
  lerAvaliacao,
  MOTIVO_AVALIACAO_INVALIDA,
  processarAvaliacoes,
  type ConversaParaAvaliar,
} from "./avaliacao";

const ORG = "00000000-0000-4000-8000-000000000001";
const AG = "00000000-0000-4000-8000-0000000000a1";
const USR = "00000000-0000-4000-8000-0000000000u1";
const AGORA = new Date("2026-12-22T15:00:00Z");

const agente = (o: Partial<AgenteDoTurno> = {}): AgenteDoTurno => ({
  id: AG,
  name: "Avaliador",
  enabled: true,
  instructions: "",
  credential_id: null,
  model: null,
  pipeline_ids: ["p1"],
  permissions: { ...PERMISSOES_PADRAO, avaliar: true },
  read_media: false,
  daily_run_limit: 10,
  ...o,
});

function montar(opts: {
  agente?: AgenteDoTurno | null;
  conversas?: ConversaParaAvaliar[];
  hoje?: number;
  resposta?: string | Error;
  pipelines?: boolean;
  schema?: boolean;
  semLead?: boolean;
  mensagens?: unknown[];
  notaFalha?: boolean;
}) {
  const runs: ExecucaoDoAgente[] = [];
  const notas: string[] = [];
  const consultas: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      consultas.push({ sql, params });
      if (sql.includes("from system_agents")) {
        if (opts.schema === false) throw Object.assign(new Error("coluna"), { code: "42703" });
        return { rows: [{ id: AG, organization_id: ORG, evaluate_after_minutes: 120 }] };
      }
      if (sql.includes("select m.direction")) {
        return {
          rows: opts.mensagens ?? [
            { direction: "outbound", type: "text", body: "R$ 100", media_url: null, media_storage_path: null, media_derived_text: null },
            { direction: "inbound", type: "text", body: "Oi, quanto custa?", media_url: null, media_storage_path: null, media_derived_text: null },
          ],
        };
      }
      if (sql.includes("assigned_to_user_id, l.owner_user_id")) return { rows: [{ atendente_id: USR }] };
      return { rows: opts.conversas ?? [] };
    }),
  };
  const portas = {
    agente: vi.fn(async () => (opts.agente === undefined ? agente() : opts.agente)),
    fuso: vi.fn(async () => "America/Sao_Paulo"),
    execucoesDesde: vi.fn(async () => opts.hoje ?? 0),
    leadAtivo: vi.fn(async () => opts.semLead ? null : ({ id: "lead-1", pipeline_id: "p1", stage_id: "s1", title: "L", tags: [], custom_fields: {} })),
    locais: vi.fn(() => ({ nota: async (t: string) => { if (opts.notaFalha) throw new Error('nota'); notas.push(t); } })),
    modelo: vi.fn(async () => {
      if (opts.resposta instanceof Error) throw opts.resposta;
      return { texto: opts.resposta ?? '{"nota": 8, "comentario": "Rápido; faltou perguntar o prazo."}', inputTokens: 10, outputTokens: 5, costCents: 0.5 };
    }),
    registrar: vi.fn(async (r: ExecucaoDoAgente) => void runs.push(r)),
  } as unknown as PortasDoTurno;
  return { pool, portas, runs, notas, consultas };
}

const conv = (n: number): ConversaParaAvaliar => ({
  conversation_id: `00000000-0000-4000-8000-00000000c0${n}`,
  contact_id: `00000000-0000-4000-8000-00000000d0${n}`,
  atendente_id: null,
});

describe("lerAvaliacao", () => {
  it("aceita JSON puro e com cerca; recusa nota fora da faixa, quebrada ou sem comentário", () => {
    expect(lerAvaliacao('{"nota": 7, "comentario": "ok"}')).toEqual({ nota: 7, comentario: "ok" });
    expect(lerAvaliacao('```json\n{"nota":0,"comentario":"ruim"}\n```')?.nota).toBe(0);
    expect(lerAvaliacao('{"nota": 11, "comentario": "x"}')).toBeNull();
    expect(lerAvaliacao('{"nota": 7.5, "comentario": "x"}')).toBeNull();
    expect(lerAvaliacao('{"nota": 7, "comentario": " "}')).toBeNull();
    expect(lerAvaliacao("sem json")).toBeNull();
    expect(lerAvaliacao("{quebrado")).toBeNull();
  });
});

describe("conversasParaAvaliar (seleção)", () => {
  it("filtra por org, não-grupo, funis do agente, prazo e ausência de avaliação posterior à última mensagem", async () => {
    const m = montar({});
    await conversasParaAvaliar(m.pool, { id: AG, organization_id: ORG, evaluate_after_minutes: 120 }, ["p1"], AGORA, 5);
    const { sql, params } = m.consultas[0]!;
    expect(sql).toContain("c.organization_id = $1");
    expect(sql).toContain("c.is_group = false");
    expect(sql).toContain("l.pipeline_id = any($3::uuid[])");
    expect(sql).toContain("r.created_at > ult.em");
    expect(sql).toContain("r.outcome = 'avaliacao'");
    expect(sql).toContain("m.direction in ('inbound','outbound')");
    expect(params[0]).toBe(ORG);
    expect(params[1]).toBe(AG);
    expect(params[2]).toEqual(["p1"]);
    expect(params[3]).toBe(new Date(AGORA.getTime() - 120 * 60_000).toISOString());
    expect(params[5]).toBe(5);
    expect(params[6]).toEqual(["avaliacao_invalida", "avaliacao_sem_lead", "avaliacao_vazia", "avaliacao_falhou"]);
    expect(sql).toContain("r.reason = any($7::text[])");
    expect(sql).not.toContain("avaliacao_invalida");
    expect(sql).toContain("m.type <> 'system'");
    expect(sql).toContain("m.status in ('failed','queued')");
  });
});

describe("processarAvaliacoes", () => {
  it("avalia: nota na linha do tempo + run avaliacao com a ação exata", async () => {
    const m = montar({ conversas: [conv(1)] });
    const r = await processarAvaliacoes({ pool: m.pool, portas: m.portas, agora: AGORA });
    expect(r.avaliadas).toBe(1);
    expect(m.notas).toEqual(["Avaliação do atendimento: nota 8/10. Rápido; faltou perguntar o prazo."]);
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]).toMatchObject({
      organization_id: ORG,
      system_agent_id: AG,
      lead_id: "lead-1",
      outcome: "avaliacao",
      actions: [{ tipo: "avaliacao", nota: 8, comentario: "Rápido; faltou perguntar o prazo.", atendente_id: USR }],
    });
    // Nunca fala com o cliente: a chamada não leva ferramenta nenhuma.
    expect((m.portas.modelo as ReturnType<typeof vi.fn>).mock.calls[0]![0].tools).toEqual({});
  });

  it("agente desligado ou sem a permissão avaliar não é avaliado", async () => {
    for (const a of [agente({ enabled: false }), agente({ permissions: { ...PERMISSOES_PADRAO, avaliar: false } })]) {
      const m = montar({ agente: a, conversas: [conv(1)] });
      const r = await processarAvaliacoes({ pool: m.pool, portas: m.portas, agora: AGORA });
      expect(r.avaliadas).toBe(0);
      expect(m.portas.modelo).not.toHaveBeenCalled();
      expect(m.runs).toHaveLength(0);
    }
  });

  it("a query dos agentes já filtra enabled, permissions.avaliar e org operante", async () => {
    const m = montar({});
    await processarAvaliacoes({ pool: m.pool, portas: m.portas, agora: AGORA });
    const sql = m.consultas[0]!.sql;
    expect(sql).toContain("sa.enabled = true");
    expect(sql).toContain("permissions->>'avaliar'");
    expect(sql).toContain("fn_org_operante(");
  });

  it("respeita o daily_run_limit: já no teto não chama o modelo; no meio da rodada, para", async () => {
    const cheio = montar({ hoje: 10, conversas: [conv(1)] });
    const r1 = await processarAvaliacoes({ pool: cheio.pool, portas: cheio.portas, agora: AGORA });
    expect(r1.limitados).toBe(1);
    expect(cheio.portas.modelo).not.toHaveBeenCalled();

    const quase = montar({ agente: agente({ daily_run_limit: 2 }), hoje: 1, conversas: [conv(1), conv(2), conv(3)] });
    const r2 = await processarAvaliacoes({ pool: quase.pool, portas: quase.portas, agora: AGORA });
    expect(r2.avaliadas).toBe(1);
    expect(r2.limitados).toBe(1);
  });

  it("resposta inválida não grava nota; fecha a conversa até a próxima mensagem com run erro", async () => {
    const m = montar({ conversas: [conv(1)], resposta: "Foi um bom atendimento!" });
    const r = await processarAvaliacoes({ pool: m.pool, portas: m.portas, agora: AGORA });
    expect(r.avaliadas).toBe(0);
    expect(r.invalidas).toBe(1);
    expect(m.notas).toEqual([]);
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]).toMatchObject({ outcome: "erro", reason: MOTIVO_AVALIACAO_INVALIDA, actions: [] });
  });

  it("falha do modelo não grava nada e a rodada segue; orçamento esgotado encerra o agente", async () => {
    const falha = montar({ conversas: [conv(1), conv(2)], resposta: new Error("boom") });
    const r1 = await processarAvaliacoes({ pool: falha.pool, portas: falha.portas, agora: AGORA });
    expect(r1.falhas).toBe(2);
    expect(falha.runs.map((x) => [x.outcome, x.reason])).toEqual([["erro", "avaliacao_falhou"], ["erro", "avaliacao_falhou"]]);

    const sem = montar({ conversas: [conv(1), conv(2)], resposta: new LlmBudgetExceededError("org") as unknown as Error });
    const r2 = await processarAvaliacoes({ pool: sem.pool, portas: sem.portas, agora: AGORA });
    expect(r2.limitados).toBe(1);
    expect(sem.portas.modelo).toHaveBeenCalledTimes(1);
    expect(sem.runs).toHaveLength(0);
  });

  it("sem lead ativo / transcrição vazia: grava run erro que fecha a conversa, sem modelo e fora do limite", async () => {
    const semLead = montar({ conversas: [conv(1)], semLead: true });
    const r = await processarAvaliacoes({ pool: semLead.pool, portas: semLead.portas, agora: AGORA });
    expect(r.avaliadas).toBe(0);
    expect(semLead.portas.modelo).not.toHaveBeenCalled();
    expect(semLead.runs).toHaveLength(1);
    expect(semLead.runs[0]).toMatchObject({ outcome: "erro", reason: "avaliacao_sem_lead", lead_id: null });

    const vazia = montar({ conversas: [conv(1)], mensagens: [] });
    await processarAvaliacoes({ pool: vazia.pool, portas: vazia.portas, agora: AGORA });
    expect(vazia.portas.modelo).not.toHaveBeenCalled();
    expect(vazia.runs[0]).toMatchObject({ outcome: "erro", reason: "avaliacao_vazia" });
  });

  it("o run vem ANTES da nota; falha da nota não repete o run e a atendente vem do lead resolvido", async () => {
    const m = montar({ conversas: [conv(1)], notaFalha: true });
    const r = await processarAvaliacoes({ pool: m.pool, portas: m.portas, agora: AGORA });
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]!.actions[0]).toMatchObject({ atendente_id: USR });
    expect(r.falhas).toBe(1);
    expect(m.notas).toEqual([]);
  });

  it("limita o trabalho por agente na rodada (passa o teto à consulta)", async () => {
    const m = montar({ conversas: [] });
    await processarAvaliacoes({ pool: m.pool, portas: m.portas, agora: AGORA, maxPorAgente: 3 });
    expect(m.consultas.at(-1)!.params[5]).toBe(3);
  });

  it("banco sem a 9133 (42703): no-op, sem efeito", async () => {
    const m = montar({ schema: false });
    const r = await processarAvaliacoes({ pool: m.pool, portas: m.portas, agora: AGORA });
    expect(r.sem_schema).toBe(true);
    expect(r.avaliadas).toBe(0);
  });
});
