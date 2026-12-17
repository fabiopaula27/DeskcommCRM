import { describe, expect, it } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import {
  AGENTE_DO_SISTEMA_HANDLER_KEY,
  DEBOUNCE_MS,
  agenteDoSistemaHandler,
  criarPortasDoAgenteDoSistema,
  enfileirarTurnosDoAgenteDoSistema,
  type AgenteDoSistemaPortas,
} from "@/workers/agente-do-sistema.handler";

const ORG = "00000000-0000-4000-8000-000000000001";
const PIPE = "00000000-0000-4000-8000-0000000000a1";
const OUTRO = "00000000-0000-4000-8000-0000000000b2";

function evento(): EventRow {
  return {
    id: "ev-1",
    organization_id: ORG,
    event_type: "message.received",
    entity_kind: "message",
    entity_id: "msg-1",
    payload: { message_id: "msg-1", conversation_id: "conv-1" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

interface Cenario {
  direction?: string;
  isGroup?: boolean;
  agentes?: { id: string; pipeline_ids: string[] }[];
  pipelineDoLead?: string | null;
  pendentes?: Set<string>;
}

function portas(c: Cenario = {}) {
  const enfileirados: { orgId: string; agentId: string; contactId: string; payload: Record<string, unknown>; runAfter: Date }[] = [];
  const orgsConsultadas: string[] = [];
  const pendentes = c.pendentes ?? new Set<string>();
  const p: AgenteDoSistemaPortas = {
    async mensagem(orgId) {
      orgsConsultadas.push(orgId);
      return { direction: c.direction ?? "inbound", conversation_id: "conv-1" };
    },
    async conversa(orgId) {
      orgsConsultadas.push(orgId);
      return { contact_id: "contact-1", is_group: c.isGroup ?? false };
    },
    async agentesLigados(orgId) {
      orgsConsultadas.push(orgId);
      return c.agentes ?? [{ id: "ag-1", pipeline_ids: [PIPE] }];
    },
    async pipelineDoLeadAtivo(orgId) {
      orgsConsultadas.push(orgId);
      return c.pipelineDoLead === undefined ? PIPE : c.pipelineDoLead;
    },
    async temJobPendente(orgId, agentId, contactId) {
      orgsConsultadas.push(orgId);
      return pendentes.has(`${agentId}:${contactId}`);
    },
    async enfileira(orgId, j) {
      orgsConsultadas.push(orgId);
      enfileirados.push({ orgId, ...j });
      pendentes.add(`${j.agentId}:${j.contactId}`);
    },
  };
  return { p, enfileirados, orgsConsultadas };
}

describe("agente do sistema — enfileira na mensagem recebida", () => {
  it("registra a chave e o evento certos", () => {
    expect(agenteDoSistemaHandler.key).toBe(AGENTE_DO_SISTEMA_HANDLER_KEY);
    expect(AGENTE_DO_SISTEMA_HANDLER_KEY).toBe("agente-do-sistema.v1");
    expect(agenteDoSistemaHandler.events).toEqual(["message.received"]);
  });

  it("agente ligado no pipeline do lead ativo: 1 job com run_after ≈ +60 s", async () => {
    const { p, enfileirados, orgsConsultadas } = portas();
    const agora = new Date("2026-12-17T12:00:00Z");
    const r = await enfileirarTurnosDoAgenteDoSistema(evento(), p, agora);
    expect(r.enfileirados).toBe(1);
    expect(enfileirados).toHaveLength(1);
    expect(enfileirados[0]!.contactId).toBe("contact-1");
    expect(enfileirados[0]!.payload).toEqual({ system_agent_id: "ag-1", conversation_id: "conv-1", message_id: "msg-1" });
    expect(enfileirados[0]!.runAfter.getTime() - agora.getTime()).toBe(DEBOUNCE_MS);
    expect(DEBOUNCE_MS).toBe(60_000);
    expect(new Set(orgsConsultadas)).toEqual(new Set([ORG]));
  });

  it("agente desligado (fora da lista de ligados): nada", async () => {
    const { p, enfileirados } = portas({ agentes: [] });
    await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(enfileirados).toHaveLength(0);
  });

  it("lead em outro pipeline: nada", async () => {
    const { p, enfileirados } = portas({ pipelineDoLead: OUTRO });
    await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(enfileirados).toHaveLength(0);
  });

  it("sem lead ativo: nada", async () => {
    const { p, enfileirados } = portas({ pipelineDoLead: null });
    await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(enfileirados).toHaveLength(0);
  });

  it("conversa de grupo: nada", async () => {
    const { p, enfileirados } = portas({ isGroup: true });
    const r = await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(r.motivo).toBe("grupo");
    expect(enfileirados).toHaveLength(0);
  });

  it("mensagem de saída (fromMe): nada", async () => {
    const { p, enfileirados } = portas({ direction: "outbound" });
    const r = await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(r.motivo).toBe("nao_inbound");
    expect(enfileirados).toHaveLength(0);
  });

  it("rajada de 5 mensagens com job pendente do mesmo agente e contato: nenhum job novo", async () => {
    const { p, enfileirados } = portas({ pendentes: new Set(["ag-1:contact-1"]) });
    for (let i = 0; i < 5; i++) await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(enfileirados).toHaveLength(0);
  });

  it("rajada de 5 mensagens sem job prévio: exatamente 1 job", async () => {
    const { p, enfileirados } = portas();
    for (let i = 0; i < 5; i++) await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(enfileirados).toHaveLength(1);
  });

  it("dois agentes no mesmo pipeline: 2 jobs", async () => {
    const { p, enfileirados } = portas({
      agentes: [
        { id: "ag-1", pipeline_ids: [PIPE] },
        { id: "ag-2", pipeline_ids: [PIPE, OUTRO] },
      ],
    });
    await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(enfileirados.map((e) => e.agentId).sort()).toEqual(["ag-1", "ag-2"]);
  });

  it("erro na leitura dos agentes: lança (o dispatcher re-tenta), nunca devolve skipped", async () => {
    const consulta: Record<string, unknown> = {};
    for (const m of ["select", "eq", "limit"]) consulta[m] = () => consulta;
    consulta["maybeSingle"] = async () => ({ data: null, error: { message: "db fora" } });
    consulta["then"] = (ok: (v: unknown) => unknown) => ok({ data: null, error: { message: "db fora" } });
    const admin = { from: () => consulta } as unknown as Parameters<typeof criarPortasDoAgenteDoSistema>[0];
    const p = await criarPortasDoAgenteDoSistema(admin);
    await expect(enfileirarTurnosDoAgenteDoSistema(evento(), p)).rejects.toThrow(/db fora/);
  });
});
