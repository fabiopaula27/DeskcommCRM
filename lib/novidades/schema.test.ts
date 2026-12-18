import { describe, expect, it } from "vitest";

import { novidadeSchema } from "./schema";

const base = { tipo: "funcao", titulo: "Algo novo", resumo: "Resumo", itens: [] };

describe("novidadeSchema", () => {
  it("reprova título vazio", () => {
    expect(novidadeSchema.safeParse({ ...base, titulo: "  " }).success).toBe(false);
  });
  it("normaliza itens multilinha, descartando linhas vazias", () => {
    const r = novidadeSchema.parse({ ...base, itens: "a\n\n b " });
    expect(r.itens).toEqual(["a", "b"]);
  });
  it("normaliza array com vazios", () => {
    expect(novidadeSchema.parse({ ...base, itens: [" a ", "", "  "] }).itens).toEqual(["a"]);
  });
  it("reprova 21 itens", () => {
    const itens = Array.from({ length: 21 }, (_, i) => `i${i}`);
    expect(novidadeSchema.safeParse({ ...base, itens }).success).toBe(false);
  });
  it("reprova tipo desconhecido", () => {
    expect(novidadeSchema.safeParse({ ...base, tipo: "outro" }).success).toBe(false);
  });
  it("itens é opcional e vira lista vazia", () => {
    const { itens: _i, ...semItens } = base;
    expect(novidadeSchema.parse(semItens).itens).toEqual([]);
  });
});
