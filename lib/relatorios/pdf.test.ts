import { describe, expect, it, vi } from "vitest";

import { coletarDadosDoPdf } from "./coletar";
import type { DadosDoRastreador } from "./rastreador";
import { gerarPdfDoRelatorio, montarRelatorio, textoDoPeriodo } from "./pdf";

const args = {
  orgId: "22222222-2222-4222-8222-222222222222",
  tz: "America/Sao_Paulo",
  from: new Date("2026-11-26T03:00:00.000Z"),
  to: new Date("2026-11-27T03:00:00.000Z"),
  de: "2026-11-26",
  ate: "2026-11-26",
};

describe("PDF do relatório", () => {
  it("seção cuja função falha vira null; as outras seguem", async () => {
    const rpc = vi.fn(async (nome: string) =>
      nome === "fn_relatorio_leads"
        ? { data: { leads_total: 5, convertidos: 1, vendas_total: 1, receita_cents: 1000, leads_por_dia: [], origens: [], vendedores: [{ user_id: "u1", leads: 5, vendas: 1, receita_cents: 1000 }] }, error: null }
        : { data: null, error: { code: "PGRST202" } },
    );
    const d = await coletarDadosDoPdf({ rpc } as never, args, async () => new Map([["u1", "Ana"]]));
    expect(d.atendimento).toBeNull();
    expect(d.leads?.vendedores[0]?.nome).toBe("Ana");
  });

  it("gera um arquivo PDF válido mesmo com seções vazias", async () => {
    const buf = await gerarPdfDoRelatorio(
      {
        periodo: { de: "2026-11-26", ate: "2026-11-26" },
        atendimento: {
          conversas: 3, ativas: 1, pausadas: 0, primeira_resposta_s: 90, enviadas: 10, enviadas_ia: 4, recebidas: 6,
          por_dia: [{ dia: "2026-11-26", total: 3 }], canais: [], atendentes: [{ nome: "Ana", conversas: 3, mensagens: 6, vendas: 0 }],
        },
        abas: ["atendimento", "templates", "leads", "metas", "funil", "rastreador", "ia"],
        resumo: { conversas: { atual: 3, anterior: 2 }, leads: { atual: 0, anterior: 0 }, vendas: { atual: 0, anterior: 0 }, receita_cents: { atual: 0, anterior: 0 } },
        leads: null, funil: { funis: [] }, metas: null, templates: null, ia: { tokens: 0, custo_cents: 0, turnos: 0 }, rastreador: null,
      },
      { empresa: "Empresa Teste", sistema: "SOLUTCRM", moeda: "BRL" },
    );
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
    expect(buf.length).toBeGreaterThan(1000);
  }, 30_000);

  const plat = { leads: 0, cliques: 0, vendas: 0, receita_cents: 0, enviados: 0, pendentes: 0, recusados: 0, extras: 0, motivos: [] };
  const rastreador = (tipos: DadosDoRastreador["tipos"]): DadosDoRastreador => ({
    disponivel: true, leads: 10, com_rastreio: 6, sem_rastreio: 4, vendas: 2, taxa: 0.2,
    plataformas: { meta_ads: plat, google_ads: plat }, tipos, por_dia: [],
  });
  const base = {
    periodo: { de: "2026-11-01", ate: "2026-11-30" },
    atendimento: null, leads: null, funil: null, metas: null, templates: null, ia: null,
  };
  const op = { empresa: "Empresa Teste", sistema: "SOLUTCRM", moeda: "BRL" };
  const textos = (no: unknown): string[] => {
    if (no === null || no === undefined || typeof no === "boolean") return [];
    if (typeof no === "string" || typeof no === "number") return [String(no)];
    if (Array.isArray(no)) return no.flatMap(textos);
    const el = no as { type?: unknown; props?: { children?: unknown } };
    if (typeof el.type === "function") return textos((el.type as (p: unknown) => unknown)(el.props));
    return textos(el.props?.children);
  };

  it("com rastreador: PDF válido e seção presente com rótulo de 80 caracteres", async () => {
    const longo = "Etapa: " + "x".repeat(73);
    const d = { ...base, rastreador: rastreador({ meta_ads: [{ evento: "MetaEtapa:1", rotulo: longo, total: 3 }], google_ads: [] }) };
    const buf = await gerarPdfDoRelatorio(d, op);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
    const t = textos(montarRelatorio(d, op)).join("|");
    expect(t).toContain("Rastreador");
    expect(t).toContain(longo);
    expect(t).toContain("Nenhum envio no período.");
  }, 30_000);

  it("rastreador null omite a seção; período aparece no topo", () => {
    const t = textos(montarRelatorio({ ...base, rastreador: null }, op)).join("|");
    expect(t).not.toContain("Rastreador");
    expect(textoDoPeriodo(base.periodo)).toBe("01/11/2026 a 30/11/2026");
    expect(t).toContain("01/11/2026 a 30/11/2026");
  });

  it("valores em dólar saem sem prefixo (~ ou ≈ viram lixo na Helvetica)", () => {
    const d = { ...base, rastreador: null, templates: { enviados: 900, respondidos: 310, gasto_usd: 42.5 }, ia: { tokens: 1, custo_cents: 2390, turnos: 1 } };
    const t = textos(montarRelatorio(d, op));
    expect(t.join("|")).not.toMatch(/[~≈]/);
    expect(t.some((x) => /^US\$\s42,50$/.test(x))).toBe(true);
  });
});
