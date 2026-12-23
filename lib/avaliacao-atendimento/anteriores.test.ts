import { describe, expect, it } from "vitest";

import { loteParaEnfileirar, previaDeAnteriores as previaBruta } from "./anteriores";

const FUSO = "America/Sao_Paulo";
const previaDeAnteriores = (a: never, ag: typeof agente, d: number, ag2: Date) => previaBruta(a, ag, d, ag2, FUSO);

type Linha = Record<string, unknown>;

/** Admin de mentira com filtros reais, e `select(_, {head, count})` devolvendo a contagem. */
function fakeAdmin(tabelas: Record<string, Linha[]>) {
  return {
    from(tabela: string) {
      let linhas = [...(tabelas[tabela] ?? [])];
      let head = false;
      const q: Record<string, unknown> = {
        select: (_c?: string, o?: { head?: boolean }) => ((head = o?.head === true), q),
        eq: (c: string, v: unknown) => {
          const [col, chave] = c.split("->>");
          linhas = linhas.filter((l) => (chave ? (l[col!] as Linha | null)?.[chave] === v : l[c] === v));
          return q;
        },
        in: (c: string, vs: unknown[]) => ((linhas = linhas.filter((l) => vs.includes(l[c]))), q),
        gt: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) > v)), q),
        gte: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) >= v)), q),
        lt: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) < v)), q),
        neq: (c: string, v: unknown) => ((linhas = linhas.filter((l) => l[c] !== v)), q),
        order: () => q,
        range: (de: number, ate: number) => ((linhas = linhas.slice(de, ate + 1)), q),
        limit: (n: number) => ((linhas = linhas.slice(0, n)), q),
        maybeSingle: () => Promise.resolve({ data: linhas[0] ?? null, error: null }),
        then: (res: (v: unknown) => unknown) =>
          res(head ? { data: null, count: linhas.length, error: null } : { data: linhas, error: null }),
      };
      return q;
    },
  } as never;
}

const AGORA = new Date("2026-12-22T15:00:00Z");
const h = (horas: number) => new Date(AGORA.getTime() - horas * 3600_000).toISOString();
const agente = {
  id: "ag1",
  organization_id: "o1",
  pipeline_ids: ["p1"],
  evaluation_settings: {},
  daily_run_limit: 3,
};
const conv = (id: string, dias: number): Linha => ({
  id, organization_id: "o1", contact_id: `c-${id}`, is_group: false, last_message_at: h(24 * dias),
});
const lead = (id: string): Linha => ({ id: `l-${id}`, organization_id: "o1", contact_id: `c-${id}`, pipeline_id: "p1", status: "open" });
const job = (convId: string): Linha => ({
  organization_id: "o1", kind: "system_agent_turn", status: "pending",
  payload: { modo: "avaliacao", system_agent_id: "ag1", conversation_id: convId },
});

function cenario(extra: Partial<Record<string, Linha[]>> = {}) {
  const ids = ["a", "b", "c", "d", "e"];
  return {
    organizations: [{ id: "o1", timezone: "America/Sao_Paulo" }],
    conversations: [...ids.map((x, i) => conv(x, 10 + i * 10)), conv("velha", 100)],
    crm_leads: [...ids.map(lead), lead("velha")],
    service_evaluations: [],
    job_queue: [],
    system_agent_runs: [],
    ...extra,
  } as Record<string, Linha[]>;
}

describe("previaDeAnteriores", () => {
  it("conta as conversas da janela do botão e a cota do dia", async () => {
    const p = await previaDeAnteriores(fakeAdmin(cenario()), agente, 90, AGORA);
    expect(p.total).toBe(5);
    expect(p.cabem_hoje).toBe(3);
    expect(p.limite_diario).toBe(3);
    expect(p.ja_avaliadas).toBe(0);
    expect(p.total_limitado).toBe(false);
    const p30 = await previaDeAnteriores(fakeAdmin(cenario()), agente, 30, AGORA);
    expect(p30.candidatas.map((c) => c.conversation_id).sort()).toEqual(["a", "b"]);
  });

  it("execuções de hoje que contam (avaliou/erro) e jobs na fila descontam da cota", async () => {
    const runs = [
      { organization_id: "o1", system_agent_id: "ag1", outcome: "avaliou", created_at: h(1), conversation_id: "x" },
      { organization_id: "o1", system_agent_id: "ag1", outcome: "nada_a_fazer", created_at: h(1), conversation_id: "y" },
      { organization_id: "o1", system_agent_id: "ag1", outcome: "avaliou", created_at: h(48), conversation_id: "z" },
    ];
    const p = await previaDeAnteriores(fakeAdmin(cenario({ system_agent_runs: runs, job_queue: [job("a")] })), agente, 90, AGORA);
    expect(p.cabem_hoje).toBe(1); // 3 − 1 avaliou hoje − 1 na fila
    expect(p.candidatas.map((c) => c.conversation_id)).not.toContain("a");
  });

  it("segundo clique: o que entrou na fila sai das candidatas e da cota — nunca passa do limite", async () => {
    const t = cenario();
    const p1 = await previaDeAnteriores(fakeAdmin(t), agente, 90, AGORA);
    const lote = p1.candidatas.slice(0, p1.cabem_hoje);
    expect(lote).toHaveLength(3);
    t.job_queue = lote.map((c) => job(c.conversation_id));
    const p2 = await previaDeAnteriores(fakeAdmin(t), agente, 90, AGORA);
    expect(p2.cabem_hoje).toBe(0);
    const ids2 = p2.candidatas.map((c) => c.conversation_id);
    for (const c of lote) expect(ids2).not.toContain(c.conversation_id);
    expect(p2.total).toBe(2);
  });

  it("ja_avaliadas conta as avaliações do agente na janela", async () => {
    const ev = [
      { organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", ultima_mensagem_em: h(24 * 10) },
      { organization_id: "o1", system_agent_id: "ag1", conversation_id: "velha", ultima_mensagem_em: h(24 * 100) },
      { organization_id: "o1", system_agent_id: "outro", conversation_id: "b", ultima_mensagem_em: h(24 * 10) },
    ];
    const p = await previaDeAnteriores(fakeAdmin(cenario({ service_evaluations: ev })), agente, 90, AGORA);
    expect(p.ja_avaliadas).toBe(1);
    expect(p.candidatas.map((c) => c.conversation_id)).not.toContain("a");
  });

  it("lote do POST: cota primeiro, só busca cabem_hoje (+1) e cota zero não varre conversas", async () => {
    const r = await loteParaEnfileirar(fakeAdmin(cenario()), agente, 90, AGORA, FUSO);
    expect(r.lote).toHaveLength(3);
    expect(r.ha_mais).toBe(true);
    expect(r.lote.map((c) => c.conversation_id)).toEqual(["a", "b", "c"]); // mais novas primeiro
    const runs = [0, 1, 2].map((i) => ({ organization_id: "o1", system_agent_id: "ag1", outcome: "avaliou", created_at: h(1), conversation_id: `r${i}` }));
    const lidas: string[] = [];
    const base = fakeAdmin(cenario({ system_agent_runs: runs })) as unknown as { from(t: string): unknown };
    const espiao = { from: (t: string) => (lidas.push(t), base.from(t)) } as never;
    const zero = await loteParaEnfileirar(espiao, agente, 90, AGORA, FUSO);
    expect(lidas).not.toContain("conversations");
    expect(zero).toEqual({ lote: [], ha_mais: false, cota: { cabem_hoje: 0, limite_diario: 3 } });
  });
});
