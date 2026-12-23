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
        eq: (c: string, v: unknown) => {
          const [col, chave] = c.split("->>");
          linhas = linhas.filter((l) => (chave ? (l[col!] as Linha | null)?.[chave] === v : l[c] === v));
          return q;
        },
        in: (c: string, vs: unknown[]) => ((linhas = linhas.filter((l) => vs.includes(l[c]))), q),
        gt: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) > v)), q),
        lt: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) < v)), q),
        neq: (c: string, v: unknown) => ((linhas = linhas.filter((l) => l[c] !== v)), q),
        order: (c: string, o?: { ascending?: boolean }) => {
          linhas.sort((x, y) => (String(x[c] ?? "") < String(y[c] ?? "") ? -1 : 1) * (o?.ascending === false ? -1 : 1));
          return q;
        },
        range: (de: number, ate: number) => ((linhas = linhas.slice(de, ate + 1)), q),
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
    const admin = fakeAdmin({ system_agents: [agente], conversations: [conv("a")], crm_leads: [lead("a")], service_evaluations: [], job_queue: [], system_agent_runs: [] });
    const r = await selecionarCandidatas(admin, AGORA);
    expect(r).toEqual([{ organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", contact_id: "c-a", last_message_at: h(3) }]);
  });

  it("ignora agente padrão/desligado, grupo, muito recente, muito antiga e lead fora do funil", async () => {
    const admin = fakeAdmin({
      system_agents: [agente, { ...agente, id: "ag2", kind: "padrao" }, { ...agente, id: "ag3", enabled: false }],
      conversations: [
        conv("recente", { last_message_at: h(1) }),
        conv("antiga", { last_message_at: h(24 * 40) }),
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
    const base = { system_agents: [agente], crm_leads: [lead("a")], job_queue: [], system_agent_runs: [], service_evaluations: [ev] };
    expect(await selecionarCandidatas(fakeAdmin({ ...base, conversations: [conv("a")] }), AGORA)).toEqual([]);
    expect(await selecionarCandidatas(fakeAdmin({ ...base, conversations: [conv("a", { last_message_at: h(2.5) })] }), AGORA)).toHaveLength(1);
  });

  it("não enfileira de novo quando há job pendente do mesmo agente+conversa+modo", async () => {
    const job = { organization_id: "o1", kind: "system_agent_turn", status: "pending", payload: { system_agent_id: "ag1", conversation_id: "a", modo: "avaliacao" } };
    const admin = fakeAdmin({ system_agents: [agente], conversations: [conv("a")], crm_leads: [lead("a")], service_evaluations: [], job_queue: [job] });
    expect(await selecionarCandidatas(admin, AGORA)).toEqual([]);
  });

  it("recusada não volta: run nada_a_fazer/erro depois da última mensagem exclui; mensagem nova reabre", async () => {
    const base = { system_agents: [agente], crm_leads: [lead("a"), lead("b")], job_queue: [], service_evaluations: [] };
    const runs = [
      { organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", outcome: "nada_a_fazer", created_at: h(1) },
      { organization_id: "o1", system_agent_id: "ag1", conversation_id: "b", outcome: "erro", created_at: h(4) },
    ];
    const r = await selecionarCandidatas(fakeAdmin({ ...base, conversations: [conv("a"), conv("b")], system_agent_runs: runs }), AGORA);
    expect(r.map((c) => c.conversation_id)).toEqual(["b"]); // b: run de antes da última mensagem
  });

  it("um erro transitório não exclui para sempre: só ≥3 erros desde a última mensagem excluem", async () => {
    const base = { system_agents: [agente], crm_leads: [lead("a")], job_queue: [], service_evaluations: [], conversations: [conv("a")] };
    const erro = (horas: number) => ({ organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", outcome: "erro", created_at: h(horas) });
    expect(await selecionarCandidatas(fakeAdmin({ ...base, system_agent_runs: [erro(1)] }), AGORA)).toHaveLength(1);
    expect(await selecionarCandidatas(fakeAdmin({ ...base, system_agent_runs: [erro(1), erro(1.5)] }), AGORA)).toHaveLength(1);
    expect(await selecionarCandidatas(fakeAdmin({ ...base, system_agent_runs: [erro(1), erro(1.5), erro(2)] }), AGORA)).toEqual([]);
    // erros de antes da última mensagem não contam
    expect(await selecionarCandidatas(fakeAdmin({ ...base, system_agent_runs: [erro(4), erro(5), erro(6)] }), AGORA)).toHaveLength(1);
    // erros de outro agente/conversa não contam
    const alheio = [{ ...erro(1), system_agent_id: "ag9" }, { ...erro(1), conversation_id: "z" }, erro(1)];
    expect(await selecionarCandidatas(fakeAdmin({ ...base, system_agent_runs: alheio }), AGORA)).toHaveLength(1);
  });

  it("pulado:limite_diario hoje (UTC) exclui o dia todo; o de ontem não", async () => {
    const base = { system_agents: [agente], crm_leads: [lead("a")], job_queue: [], service_evaluations: [], conversations: [conv("a", { last_message_at: h(11.5) })] };
    const pulo = (iso: string) => ({ organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", outcome: "pulado:limite_diario", created_at: iso });
    // AGORA = 12:00Z; início do dia UTC = 00:00Z. O pulo das 00:10Z é anterior à última mensagem (00:30Z) e ainda assim exclui: o limite vale o dia todo.
    expect(await selecionarCandidatas(fakeAdmin({ ...base, system_agent_runs: [pulo("2026-12-22T00:10:00Z")] }), AGORA)).toEqual([]);
    expect(await selecionarCandidatas(fakeAdmin({ ...base, system_agent_runs: [pulo("2026-12-21T23:50:00Z")] }), AGORA)).toHaveLength(1);
  });

  it("conversas inelegíveis (sem lead) não escondem uma elegível mais antiga", async () => {
    const lixo = Array.from({ length: 250 }, (_, i) => conv(`x${i}`, { last_message_at: h(3 + i / 1000) }));
    const velha = conv("velha", { last_message_at: h(100) });
    const admin = fakeAdmin({
      system_agents: [agente], conversations: [...lixo, velha], crm_leads: [lead("velha")], service_evaluations: [], job_queue: [], system_agent_runs: [],
    });
    expect((await selecionarCandidatas(admin, AGORA)).map((c) => c.conversation_id)).toEqual(["velha"]);
  });

  it("cota justa: um agente com muitas conversas não esvazia o outro, e as sobras são preenchidas", async () => {
    const ag2 = { ...agente, id: "ag2", pipeline_ids: ["p2"] };
    const a = Array.from({ length: 80 }, (_, i) => `a${i}`);
    const b = ["b0", "b1"];
    const admin = fakeAdmin({
      system_agents: [ag2, agente],
      conversations: [...a, ...b].map((i) => conv(i)),
      crm_leads: [...a.map((i) => lead(i)), ...b.map((i) => lead(i, { pipeline_id: "p2" }))],
      service_evaluations: [], job_queue: [], system_agent_runs: [],
    });
    const r = await selecionarCandidatas(admin, AGORA);
    expect(r).toHaveLength(LIMITE_POR_RODADA);
    expect(r.filter((c) => c.system_agent_id === "ag2")).toHaveLength(2);
    expect(r.filter((c) => c.system_agent_id === "ag1")).toHaveLength(48);
  });

  it("job running também bloqueia; job de outro agente ou de outro modo não", async () => {
    const mk = (status: string, agent: string, modo: string) => ({ organization_id: "o1", kind: "system_agent_turn", status, payload: { system_agent_id: agent, conversation_id: "a", modo } });
    const base = { system_agents: [agente], conversations: [conv("a")], crm_leads: [lead("a")], service_evaluations: [], system_agent_runs: [] };
    expect(await selecionarCandidatas(fakeAdmin({ ...base, job_queue: [mk("running", "ag1", "avaliacao")] }), AGORA)).toEqual([]);
    expect(await selecionarCandidatas(fakeAdmin({ ...base, job_queue: [mk("pending", "ag9", "avaliacao"), mk("pending", "ag1", "turno")] }), AGORA)).toHaveLength(1);
  });

  it("reação depois da avaliação não reenfileira (última mensagem real já avaliada)", async () => {
    const ev = { organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", ultima_mensagem_em: h(3) };
    const msgs = [
      { organization_id: "o1", conversation_id: "a", direction: "inbound", type: "text", sent_at: h(3) },
      { organization_id: "o1", conversation_id: "a", direction: "inbound", type: "reaction", sent_at: h(2.98) },
    ];
    const run = { organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", outcome: "avaliou", created_at: h(3 - 0.01) };
    const base = { system_agents: [agente], crm_leads: [lead("a")], job_queue: [], system_agent_runs: [run], service_evaluations: [ev], messages: msgs };
    const r = await selecionarCandidatas(fakeAdmin({ ...base, conversations: [conv("a", { last_message_at: h(2.98) })] }), AGORA);
    expect(r).toEqual([]);
    // mensagem de verdade depois da avaliação reabre (sem run posterior)
    const real = [...msgs, { organization_id: "o1", conversation_id: "a", direction: "inbound", type: "text", sent_at: h(2.98) }];
    expect(await selecionarCandidatas(fakeAdmin({ ...base, system_agent_runs: [], messages: real, conversations: [conv("a", { last_message_at: h(2.98) })] }), AGORA)).toHaveLength(1);
  });

  it("run 'avaliou' depois da última mensagem exclui", async () => {
    const run = { organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", outcome: "avaliou", created_at: h(1) };
    const admin = fakeAdmin({ system_agents: [agente], conversations: [conv("a")], crm_leads: [lead("a")], job_queue: [], service_evaluations: [], system_agent_runs: [run] });
    expect(await selecionarCandidatas(admin, AGORA)).toEqual([]);
  });

  it("consultas por conversation_id vêm em fatias de até 100 e leads em páginas", async () => {
    const ids = Array.from({ length: 230 }, (_, i) => `c${i}`);
    const tamanhos: number[] = [];
    const inner = fakeAdmin({
      system_agents: [agente], conversations: ids.map((i) => conv(i, { last_message_at: h(3) })), crm_leads: ids.map((i) => lead(i)), service_evaluations: [], job_queue: [], system_agent_runs: [], messages: [],
    }) as unknown as { from: (t: string) => Record<string, (...a: unknown[]) => unknown> };
    const admin = {
      from(t: string) {
        const q = inner.from(t);
        const emIn = q.in!;
        q.in = (c: unknown, vs: unknown) => {
          if (c === "conversation_id") tamanhos.push((vs as unknown[]).length);
          return emIn(c, vs);
        };
        return q;
      },
    } as never;
    await selecionarCandidatas(admin, AGORA);
    expect(tamanhos.length).toBeGreaterThan(0);
    expect(Math.max(...tamanhos)).toBeLessThanOrEqual(100);
  });

  it("agente de organização parada não gera candidatas", async () => {
    const tabelas = { system_agents: [agente], conversations: [conv("a")], crm_leads: [lead("a")], service_evaluations: [], job_queue: [], system_agent_runs: [] };
    expect(await selecionarCandidatas(fakeAdmin({ ...tabelas, organizations: [{ id: "o1", status: "suspended" }] }), AGORA)).toEqual([]);
    expect(await selecionarCandidatas(fakeAdmin({ ...tabelas, organizations: [{ id: "o2", status: "suspended" }] }), AGORA)).toHaveLength(1);
  });

  it("limita a LIMITE_POR_RODADA no total", async () => {
    const ids = Array.from({ length: LIMITE_POR_RODADA + 10 }, (_, i) => `c${i}`);
    const admin = fakeAdmin({
      system_agents: [agente], conversations: ids.map((i) => conv(i)), crm_leads: ids.map((i) => lead(i)), service_evaluations: [], job_queue: [],
    });
    expect(await selecionarCandidatas(admin, AGORA)).toHaveLength(LIMITE_POR_RODADA);
  });

  it("janela padrão de 30 dias: inclui conversa de 20 dias, exclui de 40; janela_dias=7 exclui a de 20", async () => {
    const base = {
      conversations: [conv("d20", { last_message_at: h(24 * 20) }), conv("d40", { last_message_at: h(24 * 40) })],
      crm_leads: [lead("d20"), lead("d40")],
      service_evaluations: [], job_queue: [], system_agent_runs: [],
    };
    const r30 = await selecionarCandidatas(fakeAdmin({ ...base, system_agents: [agente] }), AGORA);
    expect(r30.map((c) => c.conversation_id)).toEqual(["d20"]);
    const r7 = await selecionarCandidatas(
      fakeAdmin({ ...base, system_agents: [{ ...agente, evaluation_settings: { janela_dias: 7 } }] }),
      AGORA,
    );
    expect(r7).toEqual([]);
  });
});

describe("ordem global", () => {
  it("conversa nova de um lote tardio de contatos vence conversa velha do primeiro lote", async () => {
    // 151 contatos: o 151º cai no segundo lote (LOTE_DE_CONTATOS = 150) e tem a conversa mais nova.
    const ids = Array.from({ length: 151 }, (_, i) => `x${String(i).padStart(3, "0")}`);
    const conversations = ids.map((id, i) => conv(id, { last_message_at: h(i === 150 ? 3 : 24 * 5 + i) }));
    const crm_leads = ids.map((id, i) => lead(id, { last_activity_at: String(1000 - i) }));
    const admin = fakeAdmin({ system_agents: [agente], conversations, crm_leads, service_evaluations: [], job_queue: [], system_agent_runs: [] });
    const { candidatasDoAgente } = await import("./candidatas");
    const r = await candidatasDoAgente(admin, agente, AGORA, { limite: 1 });
    expect(r.map((c) => c.conversation_id)).toEqual(["x150"]);
  });
});
