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
  type MensagemDoTurno,
  type PortasDoTurno,
  type SaidaDoModelo,
} from "./system-agent-turn";
import type { EtapaDoEscopo } from "./system-agent-tools";
import type { LeadContextMessage } from "../edge/crm/get-lead-context";
import type { NativeMediaPart } from "./media-parts";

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
  mensagens?: MensagemDoTurno[];
  /** Exemplo devolvido pela porta; `null` = falhou ao carregar. */
  exemplo?: NativeMediaPart | null;
}

function montar(c: Cenario) {
  const runs: ExecucaoDoAgente[] = [];
  const movidos: unknown[] = [];
  const etiquetados: unknown[] = [];
  const atualizados: unknown[] = [];
  const midiaPedida: { provider: string; model: string }[] = [];
  const mensagensDaMidia: LeadContextMessage[][] = [];
  const exemplosPedidos: { tipo: string; path: string }[] = [];
  const conteudoDoModelo: unknown[] = [];
  const briefings: string[] = [];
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
    mensagens: async () =>
      c.mensagens ?? [{ direction: "inbound", body: TEXTO_DO_CLIENTE, sent_at: "2026-12-17T11:58:00-03:00" }],
    atividadesRecentes: async () => c.atividades ?? [],
    resolverModelo: async () => (c.escolha === undefined ? { provider: "openai", model: "gpt-4o" } : c.escolha),
    midia: async (_org, _ag, msgs, escolha) => {
      midiaPedida.push(escolha);
      mensagensDaMidia.push(msgs);
      return msgs
        .filter((m) => m.media_storage_path)
        .map((m) => ({ type: "file" as const, data: Buffer.from(m.media_storage_path!), mediaType: m.media_mime! }));
    },
    exemplo: async (_org, _ag, tipo, path) => {
      exemplosPedidos.push({ tipo, path });
      return c.exemplo === undefined ? { type: "file", data: Buffer.from(`exemplo-${tipo}`), mediaType: tipo === "foto" ? "image/png" : "application/pdf" } : c.exemplo;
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
    modelo: async ({ tools, messages }) => {
      conteudoDoModelo.push(messages[0]!.content);
      const c0 = messages[0]!.content;
      briefings.push(typeof c0 === "string" ? c0 : ((c0 as { type: string; text?: string }[])[0]!.text ?? ""));
      return c.modelo ? c.modelo(tools) : { texto: "Nada a fazer.", inputTokens: 10, outputTokens: 2, costCents: 0.5 };
    },
    registrar: async (run) => {
      runs.push(run);
    },
    atividade: async (_org, _contato, _ag, _job, resumo) => {
      atividadesEmitidas.push(resumo);
    },
  };
  return {
    portas, runs, movidos, etiquetados, atualizados, midiaPedida, atividadesEmitidas, desde: () => desdeConsultado,
    mensagensDaMidia, exemplosPedidos, conteudoDoModelo, briefings,
  };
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

describe("revisão final — o turno padrão não roda agente de atendimento", () => {
  const linha = (kind?: string) => ({
    id: AGENTE, name: "A", enabled: true, instructions: "", credential_id: null, model: null,
    pipeline_ids: [], permissions: {}, read_media: false, daily_run_limit: null, created_by: null,
    ...(kind ? { kind } : {}),
  });
  const portasCom = (rows: unknown[]) =>
    criarPortasDoTurno(
      { query: async () => ({ rows }) } as never,
      { log: { info() {}, warn() {}, error() {} } } as never,
    );

  it("kind atendimento é tratado como não encontrado", async () => {
    expect(await portasCom([linha("atendimento")]).agente(ORG, AGENTE)).toBeNull();
  });
  it("kind padrao e linha sem kind (banco antigo) seguem", async () => {
    expect(await portasCom([linha("padrao")]).agente(ORG, AGENTE)).not.toBeNull();
    expect(await portasCom([linha()]).agente(ORG, AGENTE)).not.toBeNull();
  });
  it("banco sem a coluna kind: repete sem ela", async () => {
    const sqls: string[] = [];
    const pool = {
      query: async (sql: string) => {
        sqls.push(sql);
        if (sql.includes("kind")) throw Object.assign(new Error("x"), { code: "42703" });
        return { rows: [linha()] };
      },
    };
    const p = criarPortasDoTurno(pool as never, { log: { info() {}, warn() {}, error() {} } } as never);
    expect(await p.agente(ORG, AGENTE)).not.toBeNull();
  });
});

describe("v2 — leitura guiada e de quem ler", () => {
  const P = `${ORG}/system-agents/${AGENTE}/`;
  const fotoLead: MensagemDoTurno = { id: "msg-1", direction: "inbound", body: "[imagem]", sent_at: "2026-12-17T11:50:00Z", type: "image", media_storage_path: "w/lead.jpg", media_mime: "image/jpeg" };
  const fotoEquipe: MensagemDoTurno = { id: "msg-2", direction: "outbound", body: "[imagem]", sent_at: "2026-12-17T11:51:00Z", type: "image", media_storage_path: "w/equipe.jpg", media_mime: "image/jpeg" };
  const pdfLead: MensagemDoTurno = { id: "msg-3", direction: "inbound", body: "[documento]", sent_at: "2026-12-17T11:52:00Z", type: "document", media_storage_path: "w/lead.pdf", media_mime: "application/pdf" };
  const todas = [fotoLead, fotoEquipe, pdfLead];
  const comMidia = (msgs: LeadContextMessage[]) => msgs.filter((m) => m.media_storage_path).map((m) => m.media_storage_path);
  const textos = (conteudo: unknown) =>
    Array.isArray(conteudo) ? (conteudo as { type: string; text?: string }[]).filter((x) => x.type === "text").map((x) => x.text!).join("\n") : String(conteudo);

  it("foto origem equipe: só a foto da equipe vai ao modelo; a do lead e o PDF (tipo não configurado) não", async () => {
    const m = montar({
      mensagens: todas,
      agente: agente({ media_settings: { foto: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null } } }),
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(comMidia(m.mensagensDaMidia[0]!)).toEqual(["w/equipe.jpg"]);
    // O texto das mensagens continua todo no briefing.
    expect(m.mensagensDaMidia[0]).toHaveLength(3);
  });

  it("foto origem lead: só a do lead; ambos: as duas", async () => {
    const lead = montar({ mensagens: todas, agente: agente({ media_settings: { foto: { ativo: true, origem: "lead", instrucao: "", exemplo_path: null } } }) });
    await executarTurnoDoAgenteDoSistema(job(), lead.portas, AGORA);
    expect(comMidia(lead.mensagensDaMidia[0]!)).toEqual(["w/lead.jpg"]);
    const ambos = montar({ mensagens: todas, agente: agente({ media_settings: { foto: { ativo: true, origem: "ambos", instrucao: "", exemplo_path: null } } }) });
    await executarTurnoDoAgenteDoSistema(job(), ambos.portas, AGORA);
    expect(comMidia(ambos.mensagensDaMidia[0]!)).toEqual(["w/lead.jpg", "w/equipe.jpg"]);
  });

  it("tipo desligado não é lido", async () => {
    const m = montar({ mensagens: todas, agente: agente({ media_settings: { foto: { ativo: false, origem: "ambos", instrucao: "", exemplo_path: null } } }) });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(comMidia(m.mensagensDaMidia[0] ?? [])).toEqual([]);
  });

  it("read_media desligado: nenhuma mídia, nenhum exemplo, mesmo com tipo ativo", async () => {
    const m = montar({ mensagens: todas, agente: agente({ read_media: false, media_settings: { foto: { ativo: true, origem: "ambos", instrucao: "x", exemplo_path: `${P}foto-exemplo.png` } } }) });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.mensagensDaMidia).toHaveLength(0);
    expect(m.exemplosPedidos).toHaveLength(0);
  });

  it("agente sem configuração (anterior à v2): só mídia do lead, como antes", async () => {
    const m = montar({ mensagens: todas, agente: agente() });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(comMidia(m.mensagensDaMidia[0]!)).toEqual(["w/lead.jpg", "w/lead.pdf"]);
    expect(m.exemplosPedidos).toHaveLength(0);
  });

  it("anexa exemplo e instrução rotulados, separados do arquivo recebido", async () => {
    const m = montar({
      mensagens: todas,
      agente: agente({ media_settings: { foto: { ativo: true, origem: "equipe", instrucao: "Ler o valor total do orçamento", exemplo_path: `${P}foto-exemplo.png` } } }),
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.exemplosPedidos).toEqual([{ tipo: "foto", path: `${P}foto-exemplo.png` }]);
    const conteudo = m.conteudoDoModelo[0] as { type: string; text?: string; data?: Buffer }[];
    const iExemplo = conteudo.findIndex((x) => x.type === "file" && x.data?.toString() === "exemplo-foto");
    const iRecebido = conteudo.findIndex((x) => x.type === "file" && x.data?.toString() === "w/equipe.jpg");
    expect(iExemplo).toBeGreaterThan(0);
    expect(iRecebido).toBeGreaterThan(iExemplo);
    expect(conteudo[iExemplo - 1]!.text).toMatch(/EXEMPLO/);
    expect(conteudo[iRecebido - 1]!.text).toMatch(/ARQUIVOS RECEBIDOS/);
    expect(textos(conteudo)).toContain("Ler o valor total do orçamento");
  });

  it("exemplo que não carrega: segue sem ele, com a instrução e o arquivo", async () => {
    const m = montar({
      mensagens: todas,
      exemplo: null,
      agente: agente({ media_settings: { foto: { ativo: true, origem: "equipe", instrucao: "Ler o total", exemplo_path: `${P}foto-exemplo.png` } } }),
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    const conteudo = m.conteudoDoModelo[0] as { type: string; text?: string; data?: Buffer }[];
    expect(conteudo.filter((x) => x.type === "file").map((x) => x.data!.toString())).toEqual(["w/equipe.jpg"]);
    expect(textos(conteudo)).toContain("Ler o total");
    expect(textos(conteudo)).not.toMatch(/EXEMPLO de referência/);
    expect(m.runs[0]!.outcome).toBe("nada_a_fazer");
  });

  it("sem arquivo do tipo na conversa: nem exemplo nem instrução", async () => {
    const m = montar({
      mensagens: [pdfLead],
      agente: agente({ media_settings: { foto: { ativo: true, origem: "ambos", instrucao: "Ler o total", exemplo_path: `${P}foto-exemplo.png` } } }),
    });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.exemplosPedidos).toHaveLength(0);
    expect(textos(m.conteudoDoModelo[0])).not.toContain("Ler o total");
  });
});

describe("revisão final v2 — derivado vetado e mídia velha", () => {
  const OCR_LEAD = "OCR-DO-LEAD-SECRETO";
  const OCR_EQUIPE = "OCR-DA-EQUIPE-SECRETO";
  const fotoLead: MensagemDoTurno = {
    id: "msg-1", direction: "inbound", body: `[imagem] ${OCR_LEAD}`, legenda: null, sent_at: "2026-12-17T11:50:00Z",
    type: "image", media_storage_path: "w/lead.jpg", media_mime: "image/jpeg",
  };
  const fotoEquipe: MensagemDoTurno = {
    id: "msg-2", direction: "outbound", body: `[imagem] ${OCR_EQUIPE}`, legenda: "segue", sent_at: "2026-12-17T11:51:00Z",
    type: "image", media_storage_path: "w/equipe.jpg", media_mime: "image/jpeg",
  };
  const cfg = (origem: "equipe" | "lead") => ({ media_settings: { foto: { ativo: true, origem, instrucao: "", exemplo_path: null } } });

  it("origem equipe: o derivado da foto do LEAD não chega ao modelo; o da equipe sim", async () => {
    const m = montar({ mensagens: [fotoLead, fotoEquipe], agente: agente(cfg("equipe")) });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.briefings[0]).not.toContain(OCR_LEAD);
    expect(m.briefings[0]).toContain("[arquivo não lido]");
    expect(m.briefings[0]).toContain(OCR_EQUIPE);
  });

  it("origem lead: o derivado da foto da EQUIPE não chega; a legenda fica", async () => {
    const m = montar({ mensagens: [fotoLead, fotoEquipe], agente: agente(cfg("lead")) });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.briefings[0]).not.toContain(OCR_EQUIPE);
    expect(m.briefings[0]).toContain("segue [arquivo não lido]");
    expect(m.briefings[0]).toContain(OCR_LEAD);
  });

  it("foto e depois turno só de texto: nenhuma parte de mídia é anexada de novo", async () => {
    const texto: MensagemDoTurno = { id: "msg-9", direction: "inbound", body: "ok, obrigado", sent_at: "2026-12-17T12:10:00Z" };
    const m = montar({ mensagens: [fotoLead, texto], agente: agente({ media_settings: { foto: { ativo: true, origem: "ambos", instrucao: "", exemplo_path: null } } }) });
    const j = job();
    (j.payload as Record<string, unknown>).message_id = "msg-9";
    await executarTurnoDoAgenteDoSistema(j, m.portas, AGORA);
    expect((m.mensagensDaMidia[0] ?? []).filter((x) => x.media_storage_path)).toHaveLength(0);
    expect(typeof m.conteudoDoModelo[0]).toBe("string");
  });

  it("rajada no debounce: a foto que acordou e as posteriores entram; a anterior não", async () => {
    const velha: MensagemDoTurno = { ...fotoLead, id: "msg-0", media_storage_path: "w/velha.jpg", sent_at: "2026-12-17T11:00:00Z" };
    const m = montar({ mensagens: [velha, fotoLead, fotoEquipe], agente: agente({ media_settings: { foto: { ativo: true, origem: "ambos", instrucao: "", exemplo_path: null } } }) });
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(m.mensagensDaMidia[0]!.filter((x) => x.media_storage_path).map((x) => x.media_storage_path)).toEqual(["w/lead.jpg", "w/equipe.jpg"]);
  });
});


describe("turno do agente do sistema — preencher produtos", () => {
  const PROD = "00000000-0000-4000-8000-0000000000e1";
  function comProdutos(
    fonte: "conversa" | "midia" | "ambos",
    chamadas: unknown[],
    recebido: unknown[],
    padraoId: string | null = null,
    entrada: Record<string, unknown> = { itens: [{ product_id: PROD }] },
  ) {
    const permissions: Permissoes = { ...PERMISSOES_PADRAO, produtos: true, produtos_fonte: fonte, produtos_padrao_id: padraoId };
    const m = montar({
      agente: agente({ permissions }),
      modelo: async (tools) => {
        recebido.push(await chamar(tools, "preencher_produtos", entrada));
        return { texto: "Produtos.", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    m.portas.catalogo = async () => [{ id: PROD, nome: "Armário", preco_cents: 30000, tipo_de_preco: "fixo" }];
    m.portas.locais = () => ({
      nota: async () => {},
      tarefa: async () => ({ ok: true }),
      aviso: async () => {},
      produtos: async (itens, semCatalogo) => {
        chamadas.push(semCatalogo ? { itens, semCatalogo } : itens);
        return { ok: true, adicionados: 1, ja_no_negocio: 0, ignorados: [], valor_atualizado: true };
      },
    });
    return m;
  }

  const SEM_CATALOGO = { itens: [], itens_sem_catalogo: [{ nome: "espelho", preco_unit_cents: 15000 }] };
  async function sistemaDoTurno(m: ReturnType<typeof comProdutos>) {
    const sistemas: string[] = [];
    const original = m.portas.modelo;
    m.portas.modelo = async (e) => {
      sistemas.push(e.system);
      return original(e);
    };
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    return sistemas[0]!;
  }

  it("produto padrão ativo no catálogo: o prompt manda lançar item sem equivalente e a ferramenta o repassa à porta", async () => {
    const chamadas: unknown[] = [];
    const recebido: unknown[] = [];
    const m = comProdutos("conversa", chamadas, recebido, PROD, SEM_CATALOGO);
    const sistema = await sistemaDoTurno(m);
    expect(sistema).toMatch(/itens_sem_catalogo/);
    expect(sistema).toMatch(/produto "Armário"/);
    expect(sistema).not.toMatch(/item sem equivalente no catálogo fica de fora/);
    expect(chamadas).toEqual([{ itens: [], semCatalogo: [{ nome: "espelho", preco_unit_cents: 15000 }] }]);
  });

  it("produto padrão que saiu do catálogo ativo: prompt e ferramenta voltam ao de hoje, sem erro", async () => {
    const chamadas: unknown[] = [];
    const recebido: unknown[] = [];
    const m = comProdutos("conversa", chamadas, recebido, "00000000-0000-4000-8000-0000000000ff");
    const sistema = await sistemaDoTurno(m);
    expect(sistema).not.toMatch(/itens_sem_catalogo/);
    expect(sistema).toMatch(/item sem equivalente no catálogo fica de fora/);
    expect(chamadas).toHaveLength(1);
  });

  it("com produtos ligado, o agente é orientado a usar preencher_produtos e vê produtos/valor do negócio", async () => {
    const m = comProdutos("ambos", [], []);
    m.portas.produtosDoNegocio = async () => ({ valor_cents: 90000, itens: [{ nome: "Armário", quantidade: 2, preco_unit_cents: 45000 }] });
    const sistemas: string[] = [];
    const briefings: string[] = [];
    const original = m.portas.modelo;
    m.portas.modelo = async (e) => {
      sistemas.push(e.system);
      const c = e.messages[0]!.content;
      briefings.push(typeof c === "string" ? c : JSON.stringify(c));
      return original(e);
    };
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(sistemas[0]).toMatch(/preencher_produtos/);
    expect(sistemas[0]).toMatch(/nunca em campo personalizado/i);
    expect(briefings[0]).toMatch(/## Produtos e valor do negócio/);
    expect(briefings[0]).toMatch(/Armário · 2 × R\$ 450,00/);
    expect(briefings[0]).toMatch(/Valor do negócio: R\$ 900,00/);
  });

  it("com produtos desligado, nada sobre produtos no prompt", async () => {
    const m = montar({});
    const sistemas: string[] = [];
    const original = m.portas.modelo;
    m.portas.modelo = async (e) => {
      sistemas.push(e.system + JSON.stringify(e.messages));
      return original(e);
    };
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(sistemas[0]).not.toMatch(/preencher_produtos|Produtos e valor do negócio/);
  });

  it("fonte midia numa rodada sem mídia lida → recusa, sem escrita", async () => {
    const chamadas: unknown[] = [];
    const recebido: unknown[] = [];
    const m = comProdutos("midia", chamadas, recebido);
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(chamadas).toEqual([]);
    expect(recebido[0]).toMatchObject({ ok: false, motivo: "fonte_sem_midia" });
  });

  it("fonte conversa → escreve pela porta", async () => {
    const chamadas: unknown[] = [];
    const recebido: unknown[] = [];
    const m = comProdutos("conversa", chamadas, recebido);
    await executarTurnoDoAgenteDoSistema(job(), m.portas, AGORA);
    expect(chamadas).toHaveLength(1);
    expect(m.runs[0]!.outcome).toBe("agiu");
  });
});

describe("rodada retroativa (Verificar negócios anteriores)", () => {
  const jobRetro = (acoes: unknown): JobRow =>
    ({ ...job(), payload: { system_agent_id: AGENTE, conversation_id: "conv-1", message_id: "retroativo", modo: "retroativo", acoes } }) as unknown as JobRow;
  async function nomesCom(j: JobRow, permissions: Permissoes): Promise<string[]> {
    let nomes: string[] = [];
    const m = montar({
      agente: agente({ permissions }),
      modelo: async (tools) => {
        nomes = Object.keys(tools);
        return { texto: "ok", inputTokens: 1, outputTokens: 1, costCents: 0 };
      },
    });
    await executarTurnoDoAgenteDoSistema(j, m.portas, AGORA);
    return nomes;
  }

  it("mover_etapa desmarcado nunca move etapa, mesmo com a permissão ligada no agente", async () => {
    const nomes = await nomesCom(jobRetro(["etiquetas", "nota"]), { ...PERMISSOES_PADRAO, mover_etapa: true });
    expect(nomes).not.toContain("crm_move_lead_stage");
    expect(nomes).toContain("crm_manage_tags");
    expect(nomes).toContain("registrar_nota");
  });

  it("ação forjada em `acoes` não liga permissão desligada no agente", async () => {
    const nomes = await nomesCom(jobRetro(["tarefa", "nota"]), { ...PERMISSOES_PADRAO, tarefa: false });
    expect(nomes).not.toContain("criar_tarefa");
    expect(nomes).toContain("registrar_nota");
  });

  it("acoes inválido (não-array) → nenhuma ação ligada", async () => {
    const nomes = await nomesCom(jobRetro("tudo"), { ...PERMISSOES_PADRAO });
    expect(nomes).not.toContain("crm_move_lead_stage");
    expect(nomes).not.toContain("registrar_nota");
  });

  it("payload sem modo → permissões do agente inalteradas", async () => {
    const nomes = await nomesCom(job(), { ...PERMISSOES_PADRAO });
    expect(nomes).toContain("crm_move_lead_stage");
    expect(nomes).toContain("registrar_nota");
  });
});
