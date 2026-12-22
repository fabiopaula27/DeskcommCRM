import { describe, expect, it } from "vitest";

import { LIMITE_POR_RODADA, selecionarCandidatas } from "./candidatas";

type Linha = Record<string, unknown>;

/** Admin de mentira: cada tabela devolve suas linhas; filtros eq/in/lt/gt são aplicados de verdade. */
function fakeAdmin(tabelas: Record<string, Linha[]>) {
  return {
    from(tabela: string) {
      let linhas = [...(tabelas[tabela] ?? [])];
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (c: string, v: unknown) => ((linhas = linhas.filter((l) => l[c] === v)), q),
        in: (c: string, vs: unknown[]) => ((linhas = linhas.filter((l) => vs.includes(l[c]))), q),
        gt: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) > v)), q),
        lt: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) < v)), q),
        order: () => q,
        limit: (n: number) => ((linhas = linhas.slice(0, n)), q),
        then: (res: (v: unknown) => unknown) => res({ data: linhas, error: null }),
      };
      return q;
    },
  } as never;
}

const AGORA = new Date("2026-12-22T12:00:00Z");
const h = (horas: number) => new Date(AGORA.getTime() - horas * 3600_000).toISOString();

const agente = { id: "ag1", organization_id: "o1", kind: "atendimento", enabled: true, pipeline_ids: ["p1"], evaluation_settings: {} };
const conv = (id: string, over: Linha = {}): Linha => ({
  id, organization_id: "o1", contact_id: `c-${id}`, is_group: false, last_message_at: h(3), ...over,
});
const lead = (id: string, over: Linha = {}): Linha => ({
  id: `l-${id}`, organization_id: "o1", contact_id: `c-${id}`, pipeline_id: "p1", status: "open", ...over,
});

describe("selecionarCandidatas", () => {
  it("devolve a conversa parada há mais que o prazo, com contact_id", async () => {
    const admin = fakeAdmin({ system_agents: [agente], conversations: [conv("a")], crm_leads: [lead("a")], service_evaluations: [], job_queue: [] });
    const r = await selecionarCandidatas(admin, AGORA);
    expect(r).toEqual([{ organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", contact_id: "c-a" }]);
  });

  it("ignora agente padrão/desligado, grupo, muito recente, muito antiga e lead fora do funil", async () => {
    const admin = fakeAdmin({
      system_agents: [agente, { ...agente, id: "ag2", kind: "padrao" }, { ...agente, id: "ag3", enabled: false }],
      conversations: [
        conv("recente", { last_message_at: h(1) }),
        conv("antiga", { last_message_at: h(24 * 8) }),
        conv("grupo", { is_group: true }),
        conv("outro-funil"),
        conv("lead-perdido"),
        conv("sem-lead"),
      ],
      crm_leads: [lead("recente"), lead("antiga"), lead("grupo"), lead("outro-funil", { pipeline_id: "pX" }), lead("lead-perdido", { status: "lost" })],
      service_evaluations: [],
      job_queue: [],
    });
    expect(await selecionarCandidatas(admin, AGORA)).toEqual([]);
  });

  it("respeita avaliar_apos_horas do agente", async () => {
    const admin = fakeAdmin({
      system_agents: [{ ...agente, evaluation_settings: { avaliar_apos_horas: 5 } }],
      conversations: [conv("a", { last_message_at: h(3) })],
      crm_leads: [lead("a")], service_evaluations: [], job_queue: [],
    });
    expect(await selecionarCandidatas(admin, AGORA)).toEqual([]);
  });

  it("não reavalia sem mensagem nova, mas reavalia com mensagem posterior", async () => {
    const ev = { organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", ultima_mensagem_em: h(3) };
    const base = { system_agents: [agente], crm_leads: [lead("a")], job_queue: [], service_evaluations: [ev] };
    expect(await selecionarCandidatas(fakeAdmin({ ...base, conversations: [conv("a")] }), AGORA)).toEqual([]);
    expect(await selecionarCandidatas(fakeAdmin({ ...base, conversations: [conv("a", { last_message_at: h(2.5) })] }), AGORA)).toHaveLength(1);
  });

  it("não enfileira de novo quando há job pendente do mesmo agente+conversa+modo", async () => {
    const job = { organization_id: "o1", kind: "system_agent_turn", status: "pending", payload: { system_agent_id: "ag1", conversation_id: "a", modo: "avaliacao" } };
    const admin = fakeAdmin({ system_agents: [agente], conversations: [conv("a")], crm_leads: [lead("a")], service_evaluations: [], job_queue: [job] });
    expect(await selecionarCandidatas(admin, AGORA)).toEqual([]);
  });

  it("limita a LIMITE_POR_RODADA no total", async () => {
    const ids = Array.from({ length: LIMITE_POR_RODADA + 10 }, (_, i) => `c${i}`);
    const admin = fakeAdmin({
      system_agents: [agente], conversations: ids.map((i) => conv(i)), crm_leads: ids.map((i) => lead(i)), service_evaluations: [], job_queue: [],
    });
    expect(await selecionarCandidatas(admin, AGORA)).toHaveLength(LIMITE_POR_RODADA);
  });
});
