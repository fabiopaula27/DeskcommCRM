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
  type?: string;
  mime?: string | null;
  isGroup?: boolean;
  agentes?: { id: string; pipeline_ids: string[]; read_media?: boolean; media_settings?: unknown }[];
  pipelineDoLead?: string | null;
  pendentes?: Set<string>;
}

function portas(c: Cenario = {}) {
  const enfileirados: { orgId: string; agentId: string; contactId: string; payload: Record<string, unknown>; runAfter: Date }[] = [];
  const orgsConsultadas: string[] = [];
  const chamadas: string[] = [];
  const pendentes = c.pendentes ?? new Set<string>();
  const p: AgenteDoSistemaPortas = {
    async mensagem(orgId) {
      orgsConsultadas.push(orgId);
      return { direction: c.direction ?? "inbound", conversation_id: "conv-1", type: c.type ?? "text", media_mime: c.mime ?? null };
    },
    async conversa(orgId) {
      orgsConsultadas.push(orgId);
      return { contact_id: "contact-1", is_group: c.isGroup ?? false };
    },
    async agentesLigados(orgId) {
      orgsConsultadas.push(orgId);
      chamadas.push("agentesLigados");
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
  return { p, enfileirados, orgsConsultadas, chamadas };
}

describe("agente do sistema — enfileira na mensagem recebida", () => {
  it("registra a chave e o evento certos", () => {
    expect(agenteDoSistemaHandler.key).toBe(AGENTE_DO_SISTEMA_HANDLER_KEY);
    expect(AGENTE_DO_SISTEMA_HANDLER_KEY).toBe("agente-do-sistema.v1");
    expect(agenteDoSistemaHandler.events).toEqual(["message.received", "message.sending", "message.sent", "message.outbound"]);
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

  it("mensagem de TEXTO da equipe (fromMe ou CRM): nada", async () => {
    const { p, enfileirados } = portas({
      direction: "outbound",
      agentes: [{ id: "ag-1", pipeline_ids: [PIPE], read_media: true, media_settings: { foto: { ativo: true, origem: "equipe" } } }],
    });
    const r = await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(r.motivo).toBe("saida_sem_midia");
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

describe("agente do sistema — mídia enviada pela equipe", () => {
  const FOTO_EQUIPE = { foto: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null } };
  const fotoDaEquipe = { direction: "outbound", type: "image", mime: "image/jpeg" };

  it("foto da equipe + agente com foto origem equipe: enfileira com debounce", async () => {
    const { p, enfileirados } = portas({ ...fotoDaEquipe, agentes: [{ id: "ag-1", pipeline_ids: [PIPE], read_media: true, media_settings: FOTO_EQUIPE }] });
    const agora = new Date("2026-12-22T12:00:00Z");
    const r = await enfileirarTurnosDoAgenteDoSistema(evento(), p, agora);
    expect(r.enfileirados).toBe(1);
    expect(enfileirados[0]!.runAfter.getTime() - agora.getTime()).toBe(DEBOUNCE_MS);
  });

  it("origem ambos também acorda; origem lead não", async () => {
    const { p, enfileirados } = portas({
      ...fotoDaEquipe,
      agentes: [
        { id: "ag-ambos", pipeline_ids: [PIPE], read_media: true, media_settings: { foto: { ativo: true, origem: "ambos" } } },
        { id: "ag-lead", pipeline_ids: [PIPE], read_media: true, media_settings: { foto: { ativo: true, origem: "lead" } } },
      ],
    });
    await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(enfileirados.map((e) => e.agentId)).toEqual(["ag-ambos"]);
  });

  it("read_media desligado (chave mestra) não acorda, mesmo com o tipo ativo", async () => {
    const { p, enfileirados } = portas({ ...fotoDaEquipe, agentes: [{ id: "ag-1", pipeline_ids: [PIPE], read_media: false, media_settings: FOTO_EQUIPE }] });
    await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(enfileirados).toHaveLength(0);
  });

  it("tipo desligado, tipo diferente da mídia ou sem configuração (banco sem 9133): não acorda", async () => {
    for (const media_settings of [
      { foto: { ativo: false, origem: "equipe" } },
      { documento: { ativo: true, origem: "equipe" } },
      {},
      undefined,
    ]) {
      const { p, enfileirados } = portas({ ...fotoDaEquipe, agentes: [{ id: "ag-1", pipeline_ids: [PIPE], read_media: true, media_settings }] });
      const r = await enfileirarTurnosDoAgenteDoSistema(evento(), p);
      expect(enfileirados).toHaveLength(0);
      expect(r.motivo).toBe("nenhum_agente_le_midia_da_equipe");
    }
  });

  it("PDF da equipe acorda agente com documento origem equipe; grupo segue fora", async () => {
    const ag = [{ id: "ag-1", pipeline_ids: [PIPE], read_media: true, media_settings: { documento: { ativo: true, origem: "equipe" } } }];
    const ok = portas({ direction: "outbound", type: "document", mime: "application/pdf", agentes: ag });
    expect((await enfileirarTurnosDoAgenteDoSistema(evento(), ok.p)).enfileirados).toBe(1);
    const grupo = portas({ direction: "outbound", type: "document", mime: "application/pdf", agentes: ag, isGroup: true });
    expect((await enfileirarTurnosDoAgenteDoSistema(evento(), grupo.p)).motivo).toBe("grupo");
  });

  it("job pendente do mesmo agente e contato: dedupe vale também para a saída", async () => {
    const { p, enfileirados } = portas({
      ...fotoDaEquipe,
      agentes: [{ id: "ag-1", pipeline_ids: [PIPE], read_media: true, media_settings: FOTO_EQUIPE }],
      pendentes: new Set(["ag-1:contact-1"]),
    });
    await enfileirarTurnosDoAgenteDoSistema(evento(), p);
    expect(enfileirados).toHaveLength(0);
  });

  it("banco sem media_settings: a leitura dos agentes repete sem a coluna (42703) e segue", async () => {
    const selects: string[] = [];
    const filtros: [string, unknown][] = [];
    const admin = {
      from: () => {
        let cols = "";
        const q: Record<string, unknown> = {};
        q["select"] = (c: string) => {
          cols = c;
          selects.push(c);
          return q;
        };
        q["eq"] = (k: string, v: unknown) => {
          filtros.push([k, v]);
          return q;
        };
        q["then"] = (ok: (v: unknown) => unknown) =>
          ok(
            cols.includes("media_settings")
              ? { data: null, error: { code: "42703", message: "column does not exist" } }
              : { data: [{ id: "ag-1", pipeline_ids: [PIPE], read_media: true }], error: null },
          );
        return q;
      },
    } as unknown as Parameters<typeof criarPortasDoAgenteDoSistema>[0];
    const p = await criarPortasDoAgenteDoSistema(admin);
    const r = await p.agentesLigados(ORG);
    expect(r).toEqual([{ id: "ag-1", pipeline_ids: [PIPE], read_media: true }]);
    expect(selects).toHaveLength(3);
    expect(filtros.filter(([k]) => k === "organization_id").every(([, v]) => v === ORG)).toBe(true);
  });
});

describe("agente do sistema — só o kind padrao acorda por mensagem", () => {
  function adminFalso(rejeitaKind: null | { code?: string; message: string }) {
    const filtros: [string, unknown][] = [];
    const selects: string[] = [];
    const admin = {
      from: () => {
        let comKind = false;
        const q: Record<string, unknown> = {};
        q["select"] = (c: string) => {
          selects.push(c);
          return q;
        };
        q["eq"] = (k: string, v: unknown) => {
          filtros.push([k, v]);
          if (k === "kind") comKind = true;
          return q;
        };
        q["then"] = (ok: (v: unknown) => unknown) =>
          ok(
            comKind && rejeitaKind
              ? { data: null, error: rejeitaKind }
              : { data: [{ id: "ag-1", pipeline_ids: [PIPE], read_media: true }], error: null },
          );
        return q;
      },
    } as unknown as Parameters<typeof criarPortasDoAgenteDoSistema>[0];
    return { admin, filtros, selects };
  }

  it("a leitura dos agentes ligados filtra kind = padrao (agente de atendimento não recebe turno)", async () => {
    const { admin, filtros } = adminFalso(null);
    const p = await criarPortasDoAgenteDoSistema(admin);
    await p.agentesLigados(ORG);
    expect(filtros).toContainEqual(["kind", "padrao"]);
  });

  it.each([
    [{ code: "42703", message: "column kind does not exist" }],
    [{ code: "PGRST204", message: "x" }],
    [{ message: "column system_agents.kind does not exist" }],
  ])("banco sem a coluna kind (%o): repete sem o filtro e segue", async (erro) => {
    const { admin, filtros } = adminFalso(erro);
    const p = await criarPortasDoAgenteDoSistema(admin);
    const r = await p.agentesLigados(ORG);
    expect(r).toEqual([{ id: "ag-1", pipeline_ids: [PIPE], read_media: true }]);
    expect(filtros.filter(([k]) => k === "kind")).toHaveLength(1);
  });
});

describe("agente do sistema — um evento por mensagem de saída", () => {
  const AG = [{ id: "ag-1", pipeline_ids: [PIPE], read_media: true, media_settings: { foto: { ativo: true, origem: "equipe" } } }];
  const doTrigger = (tipo: string): EventRow => ({
    ...evento(),
    event_type: tipo,
    payload: { message_id: "msg-1", conversation_id: "conv-1", direction: "outbound" },
  });
  // O emit explícito da rota de envio (app/api/v1/messages/_handler.ts): sem message_id/direction no payload.
  const doEnvioExplicito = (): EventRow => ({
    ...evento(),
    event_type: "message.sent",
    payload: { status: "sending", conversation_id: "conv-1" },
  });

  it("o message.sent explícito da rota de envio é ignorado sem ler nada", async () => {
    const { p, enfileirados, chamadas, orgsConsultadas } = portas({ direction: "outbound", type: "image", mime: "image/jpeg", agentes: AG });
    const r = await enfileirarTurnosDoAgenteDoSistema(doEnvioExplicito(), p);
    expect(r.motivo).toBe("evento_duplicado_da_rota");
    expect(enfileirados).toHaveLength(0);
    expect(chamadas).toHaveLength(0);
    expect(orgsConsultadas).toHaveLength(0);
  });

  it("envio pelo CRM (message.sending do trigger + message.sent explícito): exatamente 1 job", async () => {
    const { p, enfileirados } = portas({ direction: "outbound", type: "image", mime: "image/jpeg", agentes: AG });
    await enfileirarTurnosDoAgenteDoSistema(doTrigger("message.sending"), p);
    await enfileirarTurnosDoAgenteDoSistema(doEnvioExplicito(), p);
    expect(enfileirados).toHaveLength(1);
  });

  it("eco fromMe (message.sent do trigger, com message_id): enfileira", async () => {
    const { p, enfileirados } = portas({ direction: "outbound", type: "image", mime: "image/jpeg", agentes: AG });
    expect((await enfileirarTurnosDoAgenteDoSistema(doTrigger("message.sent"), p)).enfileirados).toBe(1);
    expect(enfileirados).toHaveLength(1);
  });

  it("texto da equipe: uma leitura da mensagem e nenhuma consulta de agentes", async () => {
    const { p, chamadas } = portas({ direction: "outbound", agentes: AG });
    const r = await enfileirarTurnosDoAgenteDoSistema(doTrigger("message.sending"), p);
    expect(r.motivo).toBe("saida_sem_midia");
    expect(chamadas).not.toContain("agentesLigados");
  });
});

describe("job pendente que bloqueia turno novo", () => {
  it("rodada retroativa na fila NÃO bloqueia o turno da mensagem nova", async () => {
    const { SQL_JOB_PENDENTE } = await import("./agente-do-sistema.handler");
    expect(SQL_JOB_PENDENTE).toMatch(/coalesce\(payload->>'modo', ''\) <> 'retroativo'/);
    expect(SQL_JOB_PENDENTE).toMatch(/organization_id = \$1/);
  });
});
