// @vitest-environment node
// O PDF precisa do zlib real do Node: sob jsdom o @react-pdf grava streams
// que nenhum leitor consegue inflar (páginas em branco).
import { inflateSync } from "node:zlib";

import { describe, expect, it, vi } from "vitest";

import { coletarDadosDoPdf, type DadosDoPdf } from "./coletar";
import type { DadosDoRastreador } from "./rastreador";
import { gerarPdfDoRelatorio, montarRelatorio, textoDoPeriodo, variacao } from "./pdf";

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
      { empresa: "Empresa Teste", sistema: "SOLUTCRM", moeda: "BRL", logo: null, geradoEm: new Date(), tz: "America/Sao_Paulo" },
    );
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
    expect(buf.length).toBeGreaterThan(1000);
  }, 30_000);

  const plat = { leads: 0, cliques: 0, vendas: 0, receita_cents: 0, enviados: 0, pendentes: 0, pulados: 0, recusados: 0, extras: 0, motivos: [] };
  const rastreador = (tipos: DadosDoRastreador["tipos"]): DadosDoRastreador => ({
    disponivel: true, leads: 10, com_rastreio: 6, sem_rastreio: 4, vendas: 2, taxa: 0.2,
    plataformas: { meta_ads: plat, google_ads: plat }, tipos, por_dia: [],
  });
  const base = {
    periodo: { de: "2026-11-01", ate: "2026-11-30" },
    abas: ["atendimento", "templates", "leads", "metas", "funil", "rastreador", "ia"] as DadosDoPdf["abas"],
    resumo: { conversas: { atual: 1, anterior: 1 }, leads: { atual: 1, anterior: 1 }, vendas: { atual: 1, anterior: 1 }, receita_cents: { atual: 1, anterior: 1 } },
    atendimento: null, leads: null, funil: null, metas: null, templates: null, ia: null,
  };
  const op = { empresa: "Empresa Teste", sistema: "SOLUTCRM", moeda: "BRL", logo: null, geradoEm: new Date("2026-12-18T13:05:00Z"), tz: "America/Sao_Paulo" };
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
    const t = textos(montarRelatorio({ ...base, abas: ["ia"], rastreador: null }, op)).join("|");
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

  const dias = Array.from({ length: 17 }, (_, i) => ({ dia: `2026-11-${String(i + 1).padStart(2, "0")}`, total: (i * 7) % 11 }));
  const cheio: DadosDoPdf = {
    ...base,
    atendimento: {
      conversas: 40, ativas: 5, pausadas: 1, primeira_resposta_s: 300, enviadas: 200, enviadas_ia: 120, recebidas: 180,
      por_dia: dias, canais: [{ rotulo: "WhatsApp", total: 30 }, { rotulo: "Instagram", total: 10 }],
      atendentes: [{ nome: "Ana", conversas: 20, mensagens: 90, vendas: 3 }],
    },
    leads: { leads: 50, convertidos: 8, vendas: 9, receita_cents: 1234500, por_dia: dias, origens: [{ rotulo: "Meta", total: 30 }], vendedores: [{ nome: "Bia", leads: 50, vendas: 9, receita_cents: 1234500 }] },
    funil: { funis: [{ nome: "Vendas", leads: 30, valor_cents: 500000 }] },
    metas: { alvo: 20, realizado: 9, produtos_itens: 12, produtos_receita_cents: 300000, top_produtos: [{ nome: "Kit", quantidade: 12, receita_cents: 300000 }] },
    templates: { enviados: 100, respondidos: 30, gasto_usd: 5 },
    ia: { tokens: 10000, custo_cents: 250, turnos: 80 },
    rastreador: rastreador({ meta_ads: [], google_ads: [] }),
    resumo: { conversas: { atual: 112, anterior: 100 }, leads: { atual: 95, anterior: 100 }, vendas: { atual: 5, anterior: 0 }, receita_cents: { atual: null, anterior: 3 } },
  };

  it("variacao devolve as frases do resumo", () => {
    expect(variacao(112, 100)).toBe("▲ 12% vs período anterior");
    expect(variacao(95, 100)).toBe("▼ 5% vs período anterior");
    expect(variacao(5, 5)).toBe("igual ao período anterior");
    expect(variacao(5, 0)).toBe("sem base");
    expect(variacao(0, 0)).toBe("sem base");
    expect(variacao(null, 3)).toBe("indisponível");
  });

  it("gerencial: só abas pedidas, cabeçalho e Gerado em", () => {
    const t = textos(montarRelatorio({ ...cheio, abas: ["ia"], atendimento: null }, op)).join("|");
    expect(t).toContain("Relatório Gerencial · Empresa Teste");
    expect(t).toContain("Consumo de IA");
    expect(t).not.toContain("Funil");
    expect(t).toMatch(/Gerado em \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}/);
    expect(t).toContain("Gerado em 18/12/2026 às 10:05");
    expect(t).toContain("indisponível");
  });

  it("seção pedida que falhou e seção vazia", () => {
    expect(textos(montarRelatorio({ ...cheio, abas: ["funil"], funil: null }, op)).join("|")).toContain("Não foi possível carregar esta seção");
    expect(textos(montarRelatorio({ ...cheio, abas: ["funil"], funil: { funis: [] } }, op)).join("|")).toContain("Nenhum dado no período");
  });

  it("PDF válido com logo inválida e todos os gráficos", async () => {
    const buf = await gerarPdfDoRelatorio(cheio, { ...op, logo: `data:image/png;base64,${"A".repeat(160)}` });
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
    const t = textos(montarRelatorio(cheio, { ...op, logo: `data:image/png;base64,${"A".repeat(160)}` })).join("|");
    expect(t).toContain("SOLUTCRM");
  }, 30_000);

  /** Texto desenhado no PDF: infla os streams e junta as strings dos operadores Tj/TJ. */
  const textoDoPdf = (buf: Buffer): string => {
    const bruto = buf.toString("latin1");
    const re = /stream\r?\n/g;
    const partes: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(bruto))) {
      const ini = m.index + m[0].length;
      const fim = bruto.indexOf("endstream", ini);
      if (fim < 0) break;
      try {
        partes.push(inflateSync(buf.subarray(ini, fim)).toString("latin1"));
      } catch {
        /* stream que não é deflate (fonte, imagem) */
      }
      re.lastIndex = fim + 9;
    }
    const hex = [...partes.join("\n").matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1] ?? "");
    return hex.map((h) => Buffer.from(h, "hex").toString("latin1")).join("");
  };

  it("o PDF desenhado contém de fato o título e as seções (não só a árvore React)", async () => {
    const buf = await gerarPdfDoRelatorio(cheio, op);
    const t = textoDoPdf(buf).replace(/\s+/g, "");
    expect(t).toContain("Relatório\u00a0Gerencial".replace("\u00a0", ""));
    expect(t).toContain("ConsumodeIA");
    expect(t).toContain("Atendimento");
  }, 30_000);

  it("seção maior que uma página quebra em vez de cortar (60 atendentes)", async () => {
    const atendentes = Array.from({ length: 60 }, (_, i) => ({ nome: `Atendente ${i}`, conversas: i, mensagens: i, vendas: 0 }));
    const d: DadosDoPdf = { ...cheio, abas: ["atendimento"], atendimento: { ...cheio.atendimento!, atendentes } };
    const buf = await gerarPdfDoRelatorio(d, op);
    expect(textoDoPdf(buf)).toContain("Atendente 59");
    const paginas = buf.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g) ?? [];
    expect(paginas.length).toBeGreaterThan(1);
  }, 30_000);
});
