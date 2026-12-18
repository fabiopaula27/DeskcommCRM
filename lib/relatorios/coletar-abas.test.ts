import { describe, expect, it, vi } from "vitest";

import { coletarDadosDoPdf, periodoAnterior } from "./coletar";

const U = "11111111-1111-4111-8111-111111111111";
const thenable = (v: unknown) => ({ then: (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(v).then(ok, ko) });
const from = new Date("2026-12-01T03:00:00Z");
const to = new Date("2026-12-19T03:00:00Z");
const args = { orgId: U, tz: "America/Sao_Paulo", from, to, de: "2026-12-01", ate: "2026-12-18" };
const sem = async () => new Map<string, string>();

describe("periodoAnterior", () => {
  it("é o intervalo [from - (to - from), from)", () => {
    expect(periodoAnterior(from, to)).toEqual({ from: new Date("2026-11-13T03:00:00Z"), to: from });
  });
  it("tem exatamente o mesmo tamanho em ms ao cruzar virada de mês", () => {
    const f = new Date("2026-03-01T03:00:00Z");
    const t = new Date("2026-03-20T02:00:00Z");
    const a = periodoAnterior(f, t);
    expect(a.to.getTime() - a.from.getTime()).toBe(t.getTime() - f.getTime());
    expect(a.to).toEqual(f);
  });
});

function rpcCom(respostas: Record<string, (a: Record<string, string>) => unknown>) {
  return vi.fn((nome: string, a: Record<string, string>) => {
    const r = respostas[nome];
    return thenable(r ? { data: r(a), error: null } : { data: null, error: { code: "x" } });
  });
}

describe("coleta por abas", () => {
  it("com abas=['ia'] não chama as outras seções, mas o resumo existe", async () => {
    const rpc = rpcCom({
      fn_uso_de_ia: () => ({ totais: { turnos: 2, custo_cents: 5 } }),
      fn_relatorio_atendimento: () => ({ conversas_resumo: { total: 3 } }),
      fn_relatorio_leads: () => ({ leads_total: 1 }),
    });
    const rastrear = vi.fn(async () => null);
    const d = await coletarDadosDoPdf({ rpc } as never, args, sem, rastrear, ["ia"]);
    const nomes = rpc.mock.calls.map((c) => c[0]);
    for (const n of ["fn_relatorio_funil", "fn_relatorio_metas", "fn_relatorio_produtos", "fn_relatorio_templates"]) expect(nomes).not.toContain(n);
    expect(d.funil).toBeNull();
    expect(d.atendimento).toBeNull();
    expect(d.leads).toBeNull();
    expect(d.ia?.turnos).toBe(2);
    expect(d.abas).toEqual(["ia"]);
    expect(rastrear).not.toHaveBeenCalled();
    expect(d.resumo.conversas.atual).toBe(3);
  });

  it("resumo traz atual e anterior", async () => {
    const rpc = rpcCom({
      fn_relatorio_atendimento: (a) => ({ conversas_resumo: { total: a.p_from === from.toISOString() ? 10 : 8 } }),
      fn_relatorio_leads: (a) =>
        a.p_from === from.toISOString()
          ? { leads_total: 7, vendas_total: 2, receita_cents: 900 }
          : { leads_total: 4, vendas_total: 1, receita_cents: 300 },
    });
    const d = await coletarDadosDoPdf({ rpc } as never, args, sem, async () => null, ["leads"]);
    expect(d.resumo.leads).toEqual({ atual: 7, anterior: 4 });
    expect(d.resumo.conversas).toEqual({ atual: 10, anterior: 8 });
    expect(d.resumo.receita_cents).toEqual({ atual: 900, anterior: 300 });
    expect(d.leads?.leads).toBe(7);
  });

  it("falha da rpc de leads deixa os cartões de leads em null", async () => {
    const rpc = rpcCom({ fn_relatorio_atendimento: () => ({ conversas_resumo: { total: 1 } }) });
    const d = await coletarDadosDoPdf({ rpc } as never, args, sem, async () => null);
    expect(d.resumo.vendas).toEqual({ atual: null, anterior: null });
    expect(d.resumo.leads.atual).toBeNull();
    expect(d.resumo.conversas.atual).toBe(1);
  });

  it("sem o parâmetro de abas, pede todas", async () => {
    const rpc = rpcCom({});
    const rastrear = vi.fn(async () => null);
    const d = await coletarDadosDoPdf({ rpc } as never, args, sem, rastrear);
    expect(d.abas).toHaveLength(7);
    expect(rastrear).toHaveBeenCalledTimes(1);
  });
});
