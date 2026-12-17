import { describe, expect, it } from "vitest";
import type { Tool } from "ai";

import { PERMISSOES_PADRAO, type Permissoes } from "@/lib/agente-do-sistema/config";
import type { JobRow } from "../queue/queue";
import { LlmBudgetExceededError } from "../edge/llm/run-model-call";
import {
  criarPortasDoTurno,
  executarTurnoDoAgenteDoSistema,
  type AgenteDoTurno,
  type ExecucaoDoAgente,
  type PortasDoTurno,
  type SaidaDoModelo,
} from "./system-agent-turn";
import type { EtapaDoEscopo } from "./system-agent-tools";

const ORG = "00000000-0000-4000-8000-000000000001";
const CONTATO = "00000000-0000-4000-8000-0000000000c1";
const AGENTE = "00000000-0000-4000-8000-0000000000a9";
const PIPE = "00000000-0000-4000-8000-0000000000a1";
const OUTRO_PIPE = "00000000-0000-4000-8000-0000000000b2";
const LEAD = "00000000-0000-4000-8000-0000000000d1";
const AGORA = new Date("2026-12-17T15:00:00Z");
const TEXTO_DO_CLIENTE = "Segue a foto das medidas da minha cozinha, 3x4 metros";

const ETAPAS: EtapaDoEscopo[] = [
  { id: "st-aberta", name: "Novo", pipeline_id: PIPE, kind: "open" },
  { id: "st-orcamento", name: "Orçamento", pipeline_id: PIPE, kind: "open" },
  { id: "st-ganho", name: "Pago", pipeline_id: PIPE, kind: "won" },
  { id: "st-outro", name: "Outro funil", pipeline_id: OUTRO_PIPE, kind: "open" },
];

function job(): JobRow {
  return {
    id: "00000000-0000-4000-8000-0000000000f1",
    organization_id: ORG,
    contact_id: CONTATO,
    kind: "system_agent_turn",
    payload: { system_agent_id: AGENTE, conversation_id: "conv-1", message_id: "msg-1" },
  } as unknown as JobRow;
}

function agente(over: Partial<AgenteDoTurno> = {}): AgenteDoTurno {
  return {
    id: AGENTE,
    name: "Organizador",
    enabled: true,
    instructions: "Se a foto for de medidas, mover para Orçamento.",
    credential_id: null,
    model: null,
    pipeline_ids: [PIPE],
    permissions: { ...PERMISSOES_PADRAO },
    read_media: true,
    daily_run_limit: 500,
    ...over,
  };
}

interface Cenario {
  agente?: AgenteDoTurno | null;
  execucoesHoje?: number;
  lead?: boolean;
  atividades?: { tipo: "etapa" | "etiqueta"; ator: "usuario" | "agente" | "sistema" | null; em: string }[];
  /** O "modelo": recebe as ferramentas e decide o que chamar. */
  modelo?: (tools: Record<string, Tool>) => Promise<SaidaDoModelo>;
  /** O provedor/modelo resolvido; `null` = nada configurado. */
  escolha?: { provider: string; model: string } | null;
}

function montar(c: Cenario) {
  const runs: ExecucaoDoAgente[] = [];
  const movidos: unknown[] = [];
  const etiquetados: unknown[] = [];
  const atualizados: unknown[] = [];
  const midiaPedida: { provider: string; model: string }[] = [];
  const atividadesEmitidas: string[] = [];
  let desdeConsultado: Date | null = null;
  const fakeTool = (alvo: unknown[]): Tool =>
    ({
      description: "fake",
      inputSchema: {},
      execute: async (input: unknown) => {
        alvo.push(input);
        return { ok: true };
      },
    }) as unknown as Tool;

  const portas: PortasDoTurno = {
    agente: async (org, id) => {
      expect(org).toBe(ORG);
      expect(id).toBe(AGENTE);
      return c.agente === undefined ? agente() : c.agente;
    },
    fuso: async () => "America/Sao_Paulo",
    execucoesDesde: async (_org, _id, desde) => {
      desdeConsultado = desde;
      return c.execucoesHoje ?? 0;
    },
    leadAtivo: async () =>
      c.lead === false
        ? null
        : { id: LEAD, pipeline_id: PIPE, stage_id: "st-aberta", title: "Cozinha", tags: [], custom_fields: {} },
    etapas: async () => ETAPAS,
    mensagens: async () => [
      { direction: "inbound", body: TEXTO_DO_CLIENTE, sent_at: "2026-12-17T11:58:00-03:00" },
    ],
    atividadesRecentes: async () => c.atividades ?? [],
    resolverModelo: async () => (c.escolha === undefined ? { provider: "openai", model: "gpt-4o" } : c.escolha),
    midia: async (_org, _ag, _msgs, escolha) => {
      midiaPedida.push(escolha);
      return [];
    },
    ferramentasMcp: async (_org, _ag, _ids, toolIds) => {
      const tools: Record<string, Tool> = {};
      for (const id of toolIds) {
        if (id === "crm_move_lead_stage") tools[id] = fakeTool(movidos);
        else if (id === "crm_manage_tags") tools[id] = fakeTool(etiquetados);
        else if (id === "crm_update_lead") tools[id] = fakeTool(atualizados);
        else tools[id] = fakeTool([]);
      }
      // Uma ferramenta proibida que "vazou" do catálogo: tem de ser descartada.
      tools["crm_send_whatsapp_message"] = fakeTool([]);
      return { tools, cleanup: async () => {} };
    },
    locais: () => ({
      nota: async () => {},
      tarefa: async () => ({ ok: true }),
      aviso: async () => {},
    }),
    modelo: async ({ tools }) =>
      c.modelo ? c.modelo(tools) : { texto: "Nada a fazer.", inputTokens: 10, outputTokens: 2, costCents: 0.5 },
    registrar: async (run) => {
      runs.push(run);
    },
    atividade: async (_org, _contato, _ag, _job, resumo) => {
      atividadesEmitidas.push(resumo);
    },
  };
  return { portas, runs, movidos, etiquetados, atualizados, midiaPedida, atividadesEmitidas, desde: () => desdeConsultado };
}

async function chamar(tools: Record<string, Tool>, nome: string, input: unknown): Promise<unknown> {
  const t = tools[nome];
  if (!t?.execute) throw new Error(`ferramenta ausente: ${nome}`);
  return t.execute(input as never, { toolCallId: "c1", messages: [] } as never);
}

describe("turno do agente do sistema — pulos", () => {
  it("agente desligado → pulado:desligado, sem chamar modelo", async () => {
    let chamou = false;
    const m = montar({
      agente: agente({ enabled: false }),
      modelo: async () => {
        chamou = true;
        return { texto: "", inputTokens: 0, outputTokens: 0, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]!.outcome).toBe("pulado:desligado");
    expect(chamou).toBe(false);
  });

  it("agente apagado durante o debounce → pulado:desligado", async () => {
    const m = montar({ agente: null });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.runs.map((r) => r.outcome)).toEqual(["pulado:desligado"]);
  });

  it("limite de 500 atingido → pulado:limite_diario, contando desde a meia-noite do fuso", async () => {
    const m = montar({ execucoesHoje: 500 });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.runs.map((r) => r.outcome)).toEqual(["pulado:limite_diario"]);
    // 17/12 meia-noite em São Paulo = 03:00Z
    expect(m.desde()?.toISOString()).toBe("2026-12-17T03:00:00.000Z");
  });

  it("orçamento esgotado → pulado:orcamento, sem relançar", async () => {
    const m = montar({
      modelo: async () => {
        throw new LlmBudgetExceededError();
      },
    });
    await expect(executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA)).resolves.toBeUndefined();
    expect(m.runs.map((r) => r.outcome)).toEqual(["pulado:orcamento"]);
  });

  it("pipelines trocados no debounce (sem lead no escopo) → pulado:sem_lead", async () => {
    const m = montar({ lead: false });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.runs.map((r) => r.outcome)).toEqual(["pulado:sem_lead"]);
  });
});

describe("turno do agente do sistema — guardas", () => {
  it("o conjunto nunca contém ferramenta de envio", async () => {
    let nomes: string[] = [];
    const m = montar({
      modelo: async (tools) => {
        nomes = Object.keys(tools);
        return { texto: "ok", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(nomes).toContain("crm_move_lead_stage");
    expect(nomes).toContain("registrar_nota");
    expect(nomes.some((n) => /send/.test(n))).toBe(false);
    expect(nomes).not.toContain("criar_tarefa"); // tarefa desligada por padrão
  });

  it("mover para etapa de outro funil é recusado e nada se move", async () => {
    let resposta: unknown;
    const m = montar({
      modelo: async (tools) => {
        resposta = await chamar(tools, "crm_move_lead_stage", { lead_id: LEAD, to_stage_id: "st-outro" });
        return { texto: "Tentei mover.", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.movidos).toHaveLength(0);
    expect(resposta).toMatchObject({ ok: false });
    expect(String((resposta as { erro_de_ensino: string }).erro_de_ensino)).toMatch(/funil/);
    expect(m.runs[0]!.outcome).toBe("nada_a_fazer");
    expect(m.runs[0]!.actions[0]).toMatchObject({ ferramenta: "crm_move_lead_stage", status: "recusada" });
  });

  it("marcar ganho sem a permissão ganho_perda é recusado", async () => {
    let resposta: unknown;
    const m = montar({
      modelo: async (tools) => {
        resposta = await chamar(tools, "crm_move_lead_stage", { lead_id: LEAD, to_stage_id: "st-ganho" });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.movidos).toHaveLength(0);
    expect(String((resposta as { erro_de_ensino: string }).erro_de_ensino)).toMatch(/ganho ou perda/);
  });

  it("com ganho_perda ligado, mover para ganho passa", async () => {
    const permissions: Permissoes = { ...PERMISSOES_PADRAO, ganho_perda: true };
    const m = montar({
      agente: agente({ permissions }),
      modelo: async (tools) => {
        await chamar(tools, "crm_move_lead_stage", { lead_id: LEAD, to_stage_id: "st-ganho" });
        return { texto: "Pagou.", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.movidos).toHaveLength(1);
  });

  it("pessoa moveu a etapa há 5 min → mover recusado, etiquetas seguem", async () => {
    const m = montar({
      atividades: [{ tipo: "etapa", ator: "usuario", em: new Date(AGORA.getTime() - 5 * 60_000).toISOString() }],
      modelo: async (tools) => {
        const r = await chamar(tools, "crm_move_lead_stage", { lead_id: LEAD, to_stage_id: "st-orcamento" });
        expect(r).toMatchObject({ ok: false });
        await chamar(tools, "crm_manage_tags", { target_kind: "lead", target_id: LEAD, add: ["medidas"] });
        return { texto: "Etiquetei.", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.movidos).toHaveLength(0);
    expect(m.etiquetados).toHaveLength(1);
    expect(m.runs[0]!.outcome).toBe("agiu");
  });

  it("só recusa por mudança humana → pulado:mudanca_humana_recente", async () => {
    const m = montar({
      atividades: [{ tipo: "etapa", ator: "usuario", em: new Date(AGORA.getTime() - 60_000).toISOString() }],
      modelo: async (tools) => {
        await chamar(tools, "crm_move_lead_stage", { lead_id: LEAD, to_stage_id: "st-orcamento" });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.runs[0]!.outcome).toBe("pulado:mudanca_humana_recente");
  });
});

describe("turno do agente do sistema — registro", () => {
  it("move com sucesso → agiu, uma atividade, nenhum texto da conversa no registro", async () => {
    const m = montar({
      modelo: async (tools) => {
        await chamar(tools, "crm_move_lead_stage", { lead_id: LEAD, to_stage_id: "st-orcamento" });
        return { texto: "A foto é de medidas, movi para Orçamento.", inputTokens: 120, outputTokens: 30, costCents: 1.5 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.movidos).toHaveLength(1);
    const run = m.runs[0]!;
    expect(run.outcome).toBe("agiu");
    expect(run.organization_id).toBe(ORG);
    expect(run.lead_id).toBe(LEAD);
    expect(run.input_tokens).toBe(120);
    expect(run.output_tokens).toBe(30);
    expect(run.cost_usd_micros).toBe(15000);
    expect(run.reason).toBe("A foto é de medidas, movi para Orçamento.");
    expect(run.actions).toEqual([
      { ferramenta: "crm_move_lead_stage", alvo: LEAD, resumo: "etapa → Orçamento", status: "feita" },
    ]);
    expect(JSON.stringify(run)).not.toContain("cozinha");
    expect(m.atividadesEmitidas).toEqual(["Agente do sistema: etapa → Orçamento"]);
  });

  it("razão é truncada em 2000", async () => {
    const m = montar({
      modelo: async () => ({ texto: "a".repeat(3000), inputTokens: 1, outputTokens: 1, costCents: 0 }),
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.runs[0]!.reason).toHaveLength(2000);
    expect(m.runs[0]!.outcome).toBe("nada_a_fazer");
    expect(m.atividadesEmitidas).toHaveLength(0);
  });

  it("exceção → linha erro e relança para a fila re-tentar", async () => {
    const m = montar({
      modelo: async () => {
        throw new Error("provedor fora");
      },
    });
    await expect(executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA)).rejects.toThrow("provedor fora");
    expect(m.runs.map((r) => r.outcome)).toEqual(["erro"]);
  });
});

describe("fix round 1 — alvo, campos, mídia e orçamento", () => {
  const OUTRO_LEAD = "00000000-0000-4000-8000-0000000000d2";
  const roda = async (c: Cenario) => {
    const m = montar(c);
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    return m;
  };
  const ensino = (r: unknown) => String((r as { erro_de_ensino?: string }).erro_de_ensino ?? "");

  it("mover OUTRO lead é recusado e nada se move", async () => {
    let r: unknown;
    const m = await roda({
      modelo: async (tools) => {
        r = await chamar(tools, "crm_move_lead_stage", { lead_id: OUTRO_LEAD, to_stage_id: "st-orcamento" });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    expect(m.movidos).toHaveLength(0);
    expect(ensino(r)).toMatch(/negócio deste atendimento/);
  });

  it("etiquetas em outro alvo são recusadas; no contato do turno passam", async () => {
    const m = await roda({
      modelo: async (tools) => {
        expect(await chamar(tools, "crm_manage_tags", { target_kind: "lead", target_id: OUTRO_LEAD, add: ["x"] })).toMatchObject({ ok: false });
        expect(await chamar(tools, "crm_manage_tags", { target_kind: "contact", target_id: OUTRO_LEAD, add: ["x"] })).toMatchObject({ ok: false });
        await chamar(tools, "crm_manage_tags", { target_kind: "contact", target_id: CONTATO, add: ["x"] });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    expect(m.etiquetados).toHaveLength(1);
  });

  it("crm_update_lead em outro lead é recusado", async () => {
    const m = await roda({
      modelo: async (tools) => {
        await chamar(tools, "crm_update_lead", { lead_id: OUTRO_LEAD, custom_fields: { medida: "3x4" } });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    expect(m.atualizados).toHaveLength(0);
  });

  it("crm_update_lead com responsável é recusado e aponta crm_assign_conversation", async () => {
    let r: unknown;
    const m = await roda({
      modelo: async (tools) => {
        r = await chamar(tools, "crm_update_lead", { lead_id: LEAD, owner_user_id: OUTRO_LEAD, custom_fields: { a: 1 } });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    expect(m.atualizados).toHaveLength(0);
    expect(ensino(r)).toMatch(/crm_assign_conversation/);
  });

  it("crm_update_lead com tags é recusado e aponta crm_manage_tags", async () => {
    let r: unknown;
    const m = await roda({
      modelo: async (tools) => {
        r = await chamar(tools, "crm_update_lead", { lead_id: LEAD, tags: ["vip"] });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    expect(m.atualizados).toHaveLength(0);
    expect(ensino(r)).toMatch(/crm_manage_tags/);
  });

  it("crm_update_lead com título/valor é recusado: só custom_fields", async () => {
    let r: unknown;
    const m = await roda({
      modelo: async (tools) => {
        r = await chamar(tools, "crm_update_lead", { lead_id: LEAD, title: "Outro", value_cents: 100 });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    expect(m.atualizados).toHaveLength(0);
    expect(ensino(r)).toMatch(/custom_fields/);
  });

  it("crm_update_lead só com custom_fields no lead do turno passa", async () => {
    const m = await roda({
      modelo: async (tools) => {
        await chamar(tools, "crm_update_lead", { lead_id: LEAD, custom_fields: { medida: "3x4" } });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    expect(m.atualizados).toHaveLength(1);
    expect(m.runs[0]!.outcome).toBe("agiu");
  });

  it("responsável em outra conversa é recusado", async () => {
    const permissions: Permissoes = { ...PERMISSOES_PADRAO, responsavel: true };
    let r: unknown;
    await roda({
      agente: agente({ permissions }),
      modelo: async (tools) => {
        r = await chamar(tools, "crm_assign_conversation", { conversation_id: "outra-conv", to_user_id: null });
        return { texto: "x", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    expect(r).toMatchObject({ ok: false });
  });

  it("mídia é montada com o MESMO provedor e modelo resolvidos", async () => {
    const m = await roda({ escolha: { provider: "anthropic", model: "claude-x" } });
    expect(m.midiaPedida).toEqual([{ provider: "anthropic", model: "claude-x" }]);
  });

  it("sem modelo resolvido, a mídia é pulada (nunca modelo vazio)", async () => {
    const m = await roda({ escolha: null });
    expect(m.midiaPedida).toHaveLength(0);
    expect(m.runs[0]!.outcome).toBe("nada_a_fazer");
  });

  it("orçamento estoura DEPOIS de uma escrita → agiu, com a ação registrada", async () => {
    const m = await roda({
      modelo: async (tools) => {
        await chamar(tools, "crm_move_lead_stage", { lead_id: LEAD, to_stage_id: "st-orcamento" });
        throw new LlmBudgetExceededError();
      },
    });
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]!.outcome).toBe("agiu");
    expect(m.runs[0]!.actions).toHaveLength(1);
  });
});

describe("revisão final — re-tentativa e proposta de campos", () => {
  it("exceção DEPOIS de uma nota feita → agiu, com a razão do erro, sem relançar", async () => {
    const m = montar({
      modelo: async (tools) => {
        await chamar(tools, "registrar_nota", { texto: "cliente mandou medidas" });
        throw new Error("provedor caiu no passo 2");
      },
    });
    await expect(executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA)).resolves.toBeUndefined();
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]!.outcome).toBe("agiu");
    expect(m.runs[0]!.actions.map((a) => a.status)).toEqual(["feita"]);
    expect(m.runs[0]!.reason).toMatch(/provedor caiu no passo 2/);
    expect(m.atividadesEmitidas).toHaveLength(1);
  });

  it("exceção sem nenhuma ação feita → erro e relança", async () => {
    const m = montar({
      modelo: async (tools) => {
        await chamar(tools, "crm_move_lead_stage", { lead_id: "00000000-0000-4000-8000-0000000000d2", to_stage_id: "st-orcamento" });
        throw new Error("provedor fora");
      },
    });
    await expect(executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA)).rejects.toThrow("provedor fora");
    expect(m.runs.map((r) => r.outcome)).toEqual(["erro"]);
  });

  it("crm_propose_lead_fields_from_document com lead de outro negócio é recusada", async () => {
    let r: unknown;
    const m = montar({
      modelo: async (tools) => {
        r = await chamar(tools, "crm_propose_lead_fields_from_document", {
          lead_id: "00000000-0000-4000-8000-0000000000d2",
          campos: [{ campo: "medida", valor: "3x4", trecho: "3x4 metros" }],
        });
        return { texto: "ok", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(r).toMatchObject({ ok: false });
    expect(m.runs[0]!.actions).toEqual([
      expect.objectContaining({ ferramenta: "crm_propose_lead_fields_from_document", status: "recusada", motivo: "outro_alvo" }),
    ]);
  });

  it("crm_propose_lead_fields_from_document sem lead_id é recusada (o alvo é obrigatório)", async () => {
    let r: unknown;
    const m = montar({
      modelo: async (tools) => {
        r = await chamar(tools, "crm_propose_lead_fields_from_document", {
          campos: [{ campo: "medida", valor: "3x4", trecho: "3x4 metros" }],
        });
        return { texto: "ok", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(r).toMatchObject({ ok: false });
  });
});

describe("revisão final — a contagem do limite no worker", () => {
  it("cinco erros hoje não atingem um limite de 5: a query só conta agiu e nada_a_fazer", async () => {
    const linhas = ["erro", "erro", "erro", "erro", "erro"];
    let params: unknown[] = [];
    const pool = {
      query: async (_sql: string, p: unknown[]) => {
        params = p;
        const desfechos = p.find((x) => Array.isArray(x)) as string[] | undefined;
        const n = desfechos ? linhas.filter((o) => desfechos.includes(o)).length : linhas.length;
        return { rows: [{ n: String(n) }] };
      },
    };
    const portas = criarPortasDoTurno(pool as never, { log: { info() {}, warn() {}, error() {} } } as never);
    const hoje = await portas.execucoesDesde(ORG, AGENTE, AGORA);
    expect(hoje).toBe(0);
    expect(params).toContainEqual(["agiu", "nada_a_fazer"]);
  });
});
