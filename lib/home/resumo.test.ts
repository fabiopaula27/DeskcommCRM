import { describe, expect, it } from "vitest";

import { resumirHome, type LeadDaHome } from "./resumo";

const FUSO = "America/Sao_Paulo";
// 2026-12-04 15:00 em São Paulo.
const AGORA = new Date("2026-12-04T18:00:00Z");

const lead = (p: Partial<LeadDaHome>): LeadDaHome => ({
  created_at: "2026-12-04T12:00:00Z",
  status: "open",
  closed_at: null,
  updated_at: "2026-12-04T12:00:00Z",
  value_cents: null,
  source: "whatsapp",
  ...p,
});

describe("resumirHome", () => {
  it("sem leads: tudo zero, séries com 30 e 12 pontos", () => {
    const r = resumirHome([], AGORA, FUSO);
    expect(r).toMatchObject({ totalLeads: 0, vendasMes: 0, receitaMesCents: 0, abertos: 0, taxaConversao: 0 });
    expect(r.serie30d).toHaveLength(30);
    expect(r.serie12m).toHaveLength(12);
    expect(r.serie12m.at(-1)?.chave).toBe("2026-12");
    expect(r.serie30d.at(-1)?.chave).toBe("2026-12-04");
    expect(r.canais30d).toEqual([]);
  });

  it("ganho no mês soma venda e receita; valor nulo conta como venda de 0", () => {
    const r = resumirHome(
      [
        lead({ status: "won", closed_at: "2026-12-02T15:00:00Z", value_cents: 150000 }),
        lead({ status: "won", closed_at: "2026-12-03T15:00:00Z", value_cents: null }),
        lead({ status: "won", closed_at: "2026-11-10T15:00:00Z", value_cents: 999 }),
        lead({ status: "open" }),
      ],
      AGORA,
      FUSO,
    );
    expect(r.vendasMes).toBe(2);
    expect(r.receitaMesCents).toBe(150000);
    expect(r.totalGanhos).toBe(3);
    expect(r.abertos).toBe(1);
    expect(r.taxaConversao).toBeCloseTo(3 / 4);
    expect(r.serie12m.find((p) => p.chave === "2026-11")?.receitaCents).toBe(999);
  });

  it("ganho sem closed_at usa updated_at", () => {
    const r = resumirHome([lead({ status: "won", closed_at: null, updated_at: "2026-12-01T15:00:00Z", value_cents: 100 })], AGORA, FUSO);
    expect(r.vendasMes).toBe(1);
    expect(r.receitaMesCents).toBe(100);
  });

  it("borda de fuso: 23:30 de 30/11 em SP é novembro, não dezembro", () => {
    const r = resumirHome([lead({ created_at: "2026-12-01T02:30:00Z" })], AGORA, FUSO);
    expect(r.leadsMes).toBe(0);
    expect(r.serie12m.find((p) => p.chave === "2026-11")?.leads).toBe(1);
  });

  it("conta os de hoje e agrupa canais dos últimos 30 dias, origem vazia em 'outros'", () => {
    const r = resumirHome(
      [lead({}), lead({ source: "instagram" }), lead({ source: null }), lead({ source: "whatsapp", created_at: "2026-09-01T12:00:00Z" })],
      AGORA,
      FUSO,
    );
    expect(r.leadsHoje).toBe(3);
    expect(r.canais30d).toEqual([
      { source: "instagram", total: 1 },
      { source: "outros", total: 1 },
      { source: "whatsapp", total: 1 },
    ]);
  });
});
