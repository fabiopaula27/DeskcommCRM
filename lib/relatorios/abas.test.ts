import { describe, expect, it } from "vitest";
import {
  ABAS_DO_PDF,
  ROTULO_DA_ABA,
  abasSchema,
  lerAbasDaQuery,
  nomeDoArquivoDoRelatorio,
} from "./abas";

describe("lerAbasDaQuery", () => {
  it("null e 'todas' dão todas as abas", () => {
    expect(lerAbasDaQuery(null)).toEqual({ ok: true, abas: [...ABAS_DO_PDF] });
    expect(lerAbasDaQuery("todas")).toEqual({ ok: true, abas: [...ABAS_DO_PDF] });
  });
  it("ordena pela ordem canônica e remove duplicatas", () => {
    expect(lerAbasDaQuery("ia,atendimento,ia")).toEqual({ ok: true, abas: ["atendimento", "ia"] });
  });
  it("recusa mistura, chave desconhecida e lista vazia", () => {
    expect(lerAbasDaQuery("todas,ia").ok).toBe(false);
    expect(lerAbasDaQuery("xpto").ok).toBe(false);
    expect(lerAbasDaQuery("").ok).toBe(false);
  });
});

describe("abasSchema", () => {
  it("aceita null e recusa lista vazia", () => {
    expect(abasSchema.safeParse([]).success).toBe(false);
    expect(abasSchema.safeParse(null).success).toBe(true);
  });
});

describe("rótulos", () => {
  it("cobre toda aba", () => {
    expect(Object.keys(ROTULO_DA_ABA)).toEqual([...ABAS_DO_PDF]);
    expect(ROTULO_DA_ABA.templates).toBe("Templates Oficiais");
  });
});

describe("nomeDoArquivoDoRelatorio", () => {
  it("monta o nome", () => {
    expect(nomeDoArquivoDoRelatorio("SOLUTCRM", "2026-12-01", "2026-12-18")).toBe(
      "SOLUTCRM_Relatorio_01-12-2026_a_18-12-2026.pdf",
    );
    expect(nomeDoArquivoDoRelatorio("Gestor da Wéb", "2026-12-01", "2026-12-01")).toBe(
      "GestordaWeb_Relatorio_01-12-2026_a_01-12-2026.pdf",
    );
    expect(nomeDoArquivoDoRelatorio("", "2026-12-01", "2026-12-01")).toBe(
      "Relatorio_01-12-2026_a_01-12-2026.pdf",
    );
  });
});
