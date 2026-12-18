import { describe, expect, it } from "vitest";
import {
  FORMAS_DE_PAGAMENTO,
  SECOES_PADRAO,
  VISUAIS,
  gerarParcelas,
  lerContrato,
  lerParcelas,
  lerSecoesLivres,
  lerTipoDocumento,
  lerVisual,
  parteVazia,
  somaDasParcelas,
} from "./estrutura";

const base = { forma: "boleto" as const, observacao: null };

describe("gerarParcelas", () => {
  it("põe o resto na 1ª parcela e soma mês a mês", () => {
    const p = gerarParcelas({ totalCents: 100000, quantidade: 3, primeiroVencimento: "2026-02-02", ...base });
    expect(p.map((x) => x.valor_cents)).toEqual([33334, 33333, 33333]);
    expect(p.map((x) => x.vencimento)).toEqual(["2026-02-02", "2026-03-02", "2026-04-02"]);
  });

  it("dia 31 cai no último dia do mês curto e volta a 31", () => {
    const p = gerarParcelas({ totalCents: 3000, quantidade: 3, primeiroVencimento: "2026-01-31", ...base });
    expect(p.map((x) => x.vencimento)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    const b = gerarParcelas({ totalCents: 2000, quantidade: 2, primeiroVencimento: "2028-01-31", ...base });
    expect(b[1]!.vencimento).toBe("2028-02-29");
  });

  it("vira o ano", () => {
    const p = gerarParcelas({ totalCents: 3000, quantidade: 3, primeiroVencimento: "2026-11-15", ...base });
    expect(p.map((x) => x.vencimento)).toEqual(["2026-11-15", "2026-12-15", "2027-01-15"]);
  });

  it("recusa quantidade fora de 1..60 e total negativo", () => {
    const a = { totalCents: 1000, primeiroVencimento: "2026-02-02", ...base };
    expect(() => gerarParcelas({ ...a, quantidade: 0 })).toThrow(RangeError);
    expect(() => gerarParcelas({ ...a, quantidade: 61 })).toThrow(RangeError);
    expect(() => gerarParcelas({ ...a, totalCents: -1, quantidade: 2 })).toThrow(RangeError);
  });

  it("a soma fecha o total para 1 a 12 parcelas", () => {
    for (const total of [100000, 99999]) {
      for (let q = 1; q <= 12; q++) {
        const p = gerarParcelas({ totalCents: total, quantidade: q, primeiroVencimento: "2026-02-02", ...base });
        expect(p).toHaveLength(q);
        expect(somaDasParcelas(p)).toBe(total);
      }
    }
  });
});

describe("lerParcelas", () => {
  it("lixo que não é array vira []", () => {
    expect(lerParcelas({})).toEqual([]);
    expect(lerParcelas(null)).toEqual([]);
  });
  it("descarta a linha ruim e mantém as válidas", () => {
    const ok = { vencimento: "2026-02-02", valor_cents: 500, forma: "pix", observacao: null };
    const r = lerParcelas([
      { ...ok, vencimento: "2026-13-01" },
      { ...ok, valor_cents: -1 },
      { ...ok, vencimento: "2026-02-30" },
      ok,
    ]);
    expect(r).toEqual([ok]);
  });
});

describe("lerSecoesLivres", () => {
  it("null e não-array dão null", () => {
    expect(lerSecoesLivres(null)).toBeNull();
    expect(lerSecoesLivres("x")).toBeNull();
  });
  it("descarta item sem id ou titulo string", () => {
    const r = lerSecoesLivres([{ id: "a", titulo: "A", texto: "t" }, { titulo: "B", texto: "t" }, { id: "c", texto: "t" }, { id: 1, titulo: "D" }]);
    expect(r).toEqual([{ id: "a", titulo: "A", texto: "t" }]);
  });
  it("array vazio é lista vazia, não o modelo", () => {
    expect(lerSecoesLivres([])).toEqual([]);
  });
});

describe("leitores simples", () => {
  it("visual e tipo desconhecidos caem no padrão", () => {
    expect(lerVisual("xyz")).toBe("padrao");
    expect(lerVisual("minimalista")).toBe("minimalista");
    for (const antigo of ["classico", "moderno", "corporativo", "elegante", "contrato_verde"]) {
      expect(lerVisual(antigo)).toBe("executivo");
    }
    expect(lerTipoDocumento(undefined)).toBe("proposta");
    expect(lerTipoDocumento("contrato")).toBe("contrato");
  });
  it("lerContrato tolera lixo e completa partes", () => {
    expect(lerContrato(null)).toBeNull();
    expect(lerContrato([])).toBeNull();
    const c = lerContrato({ contratante: { nome: "X" }, inicio: "2026-02-02", termino: "lixo" });
    expect(c?.contratante.nome).toBe("X");
    expect(c?.contratante.documento).toBe("");
    expect(c?.contratado).toEqual(parteVazia());
    expect(c?.inicio).toBe("2026-02-02");
    expect(c?.termino).toBeNull();
  });
});

describe("catálogos", () => {
  it("seções-padrão na ordem, observacoes por último", () => {
    expect(SECOES_PADRAO.map((s) => s.id)).toEqual([
      "resumo", "contexto", "objetivos", "solucao", "escopo_funcional", "escopo_tecnico", "premissas",
      "limitacoes", "testes", "etapas", "prazo", "investimento", "incluido", "nao_incluido",
      "responsabilidades", "garantia", "condicoes_comerciais", "aprovacao", "observacoes",
    ]);
    expect(SECOES_PADRAO.at(-1)!.titulo).toBe("OBSERVAÇÕES");
  });
  it("visuais e formas", () => {
    expect(VISUAIS.map((v) => v.slug)).toEqual(["padrao", "executivo", "minimalista", "noturna"]);
    expect(VISUAIS[0]!.nome).toBe("Padrão (atual)");
    expect(FORMAS_DE_PAGAMENTO.map((f) => f.valor)).toEqual(["boleto", "pix", "cartao", "transferencia", "dinheiro", "outro"]);
  });
});

describe("SECOES_PADRAO — Aprovação opcional", () => {
  it("tem Aprovação com texto padrão, antes de OBSERVAÇÕES", async () => {
    const { SECOES_PADRAO } = await import("./estrutura");
    const i = SECOES_PADRAO.findIndex((s) => s.id === "aprovacao");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(SECOES_PADRAO[i]!.titulo).toBe("Aprovação");
    expect((SECOES_PADRAO[i]!.textoPadrao ?? "").length).toBeGreaterThan(0);
    expect(SECOES_PADRAO[i + 1]!.id).toBe("observacoes");
  });
});
