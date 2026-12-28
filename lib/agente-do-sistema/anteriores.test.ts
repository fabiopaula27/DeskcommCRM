import { describe, expect, it } from "vitest";

import { PERMISSOES_PADRAO } from "./config";
import { permissoesDaRodadaRetroativa } from "./config";
import {
  chaveRetroativa,
  enfileirarRetroativas,
  loteRetroativo,
  previaRetroativa,
  TETO_DA_PREVIA,
} from "./anteriores";

const FUSO = "America/Sao_Paulo";
type Linha = Record<string, unknown>;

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
        order: () => q,
        range: (de: number, ate: number) => ((linhas = linhas.slice(de, ate + 1)), q),
        limit: (n: number) => ((linhas = linhas.slice(0, n)), q),
        then: (res: (v: unknown) => unknown) =>
          res(head ? { data: null, count: linhas.length, error: null } : { data: linhas, error: null }),
      };
      return q;
    },
  } as never;
}

const AGORA = new Date("2026-12-28T15:00:00Z");
const d = (dias: number) => new Date(AGORA.getTime() - dias * 86_400_000).toISOString();
const agente = { id: "ag1", organization_id: "o1", pipeline_ids: ["p1"], daily_run_limit: 3 };
const conv = (id: string, dias: number, extra: Linha = {}): Linha => ({
  id, organization_id: "o1", contact_id: `c-${id}`, is_group: false, last_message_at: d(dias), ...extra,
});
const lead = (id: string, extra: Linha = {}): Linha => ({
  id: `l-${id}`, organization_id: "o1", contact_id: `c-${id}`, pipeline_id: "p1", status: "open", ...extra,
});

function cenario(extra: Partial<Record<string, Linha[]>> = {}) {
  return {
    crm_leads: ["a", "b", "c", "d", "e"].map((x) => lead(x)),
    conversations: [conv("a", 1), conv("b", 2), conv("c", 3), conv("d", 40), conv("e", 5, { is_group: true })],
    job_queue: [],
    system_agent_runs: [],
    ...extra,
  };
}

describe("permissoesDaRodadaRetroativa", () => {
  it("interseção: ligada ∩ escolhida; forjada não liga; produtos_fonte mantido", () => {
    const p = permissoesDaRodadaRetroativa(
      { ...PERMISSOES_PADRAO, produtos: true, produtos_fonte: "midia" },
      ["produtos", "tarefa", "nota", "lixo"],
    );
    expect(p).toEqual({
      ...PERMISSOES_PADRAO,
      mover_etapa: false, etiquetas: false, campos: false, nota: true, tarefa: false, produtos: true, produtos_fonte: "midia",
    });
  });
});

describe("prévia e lote retroativos", () => {
  it("só conversas não-grupo dos funis do agente dentro da janela", async () => {
    const p = await previaRetroativa(fakeAdmin(cenario()), agente, 30, AGORA, FUSO);
    expect(p.candidatas.map((c) => c.conversation_id)).toEqual(["a", "b", "c"]);
    expect(p).toMatchObject({ total: 3, total_limitado: false, cabem_hoje: 3, limite_diario: 3 });
  });

  it("agente sem funis → total 0", async () => {
    const p = await previaRetroativa(fakeAdmin(cenario()), { ...agente, pipeline_ids: [] }, 30, AGORA, FUSO);
    expect(p.total).toBe(0);
  });

  it("lead de outro funil ou de outra org não entra", async () => {
    const t = cenario({ crm_leads: [lead("a", { pipeline_id: "p2" }), lead("b", { organization_id: "o2" }), lead("c")] });
    const p = await previaRetroativa(fakeAdmin(t), agente, 30, AGORA, FUSO);
    expect(p.candidatas.map((c) => c.conversation_id)).toEqual(["c"]);
  });

  it("conversa com job pending do agente não entra; cota desconta fila e execuções de hoje", async () => {
    const t = cenario({
      job_queue: [{ organization_id: "o1", kind: "system_agent_turn", status: "pending", payload: { system_agent_id: "ag1", conversation_id: "a" } }],
      system_agent_runs: [{ organization_id: "o1", system_agent_id: "ag1", outcome: "agiu", created_at: AGORA.toISOString() }],
    });
    const p = await previaRetroativa(fakeAdmin(t), agente, 30, AGORA, FUSO);
    expect(p.candidatas.map((c) => c.conversation_id)).toEqual(["b", "c"]);
    expect(p.cabem_hoje).toBe(1);
  });

  it("limite quase cheio: lote só com o que cabe e ha_mais", async () => {
    const t = cenario({ system_agent_runs: [{ organization_id: "o1", system_agent_id: "ag1", outcome: "nada_a_fazer", created_at: AGORA.toISOString() }, { organization_id: "o1", system_agent_id: "ag1", outcome: "agiu", created_at: AGORA.toISOString() }] });
    const r = await loteRetroativo(fakeAdmin(t), agente, 30, AGORA, FUSO);
    expect(r.lote.map((c) => c.conversation_id)).toEqual(["a"]);
    expect(r.ha_mais).toBe(true);
  });

  it("teto da prévia é 200", () => expect(TETO_DA_PREVIA).toBe(200));
});

describe("enfileirarRetroativas", () => {
  const c = { organization_id: "o1", system_agent_id: "ag1", conversation_id: "a", contact_id: "c-a", last_message_at: d(1) };

  it("chave determinística por agente+conversa+última mensagem+dia UTC, diferente da do atendimento", () => {
    expect(chaveRetroativa(c, AGORA)).toBe(chaveRetroativa(c, new Date("2026-12-28T23:59:00Z")));
    expect(chaveRetroativa(c, AGORA)).not.toBe(chaveRetroativa(c, new Date("2026-12-29T00:01:00Z")));
    expect(chaveRetroativa(c, AGORA)).not.toBe(chaveRetroativa({ ...c, last_message_at: d(0) }, AGORA));
    expect(chaveRetroativa(c, AGORA)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("payload leva modo retroativo e acoes; repetido vira ja_na_fila", async () => {
    const jobs: Linha[] = [];
    const pool = {
      async query(sql: string, p: unknown[]) {
        if (sql.startsWith("insert into job_queue")) {
          if (jobs.some((j) => j.source_event_id === p[3])) throw Object.assign(new Error("dup"), { code: "23505" });
          const j = { id: `j${jobs.length}`, organization_id: p[0], source_event_id: p[3], payload: p[4] };
          jobs.push(j);
          return { rows: [j] };
        }
        return { rows: jobs.filter((j) => j.source_event_id === p[1]) };
      },
    };
    const r1 = await enfileirarRetroativas(pool, [c], ["nota"], "rid", AGORA);
    const r2 = await enfileirarRetroativas(pool, [c], ["nota"], "rid", AGORA);
    expect(r1).toEqual({ enfileirados: 1, falhas: 0, repetidos: 0 });
    expect(r2).toEqual({ enfileirados: 0, falhas: 0, repetidos: 1 });
    expect(jobs[0]!.payload).toEqual({ system_agent_id: "ag1", conversation_id: "a", message_id: "retroativo", modo: "retroativo", acoes: ["nota"] });
  });
});
