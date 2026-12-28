import { describe, expect, it } from "vitest";

import { COLUNAS_DO_PLANO, edicaoDoPlanoSchema, novoPlanoSchema } from "./cobranca-plano";

const base = { nome: "Pro", preco_cents: 9990, intervalo: "mes", trial_dias: 7 } as const;

describe("tokens_ia_mes no plano", () => {
  it("aceita tokens inteiros ≥ 1 e null (sem limite); recusa < 1 e fracionado", () => {
    expect(novoPlanoSchema.safeParse({ ...base, tokens_ia_mes: 3_000_000 }).success).toBe(true);
    expect(novoPlanoSchema.safeParse({ ...base, tokens_ia_mes: null }).success).toBe(true);
    expect(novoPlanoSchema.safeParse({ ...base, tokens_ia_mes: 0 }).success).toBe(false);
    expect(novoPlanoSchema.safeParse({ ...base, tokens_ia_mes: -5 }).success).toBe(false);
    expect(novoPlanoSchema.safeParse({ ...base, tokens_ia_mes: 1.5 }).success).toBe(false);
  });
  it("vale também na edição parcial, e a coluna é lida pela tela", () => {
    expect(edicaoDoPlanoSchema.safeParse({ tokens_ia_mes: 0 }).success).toBe(false);
    expect(edicaoDoPlanoSchema.safeParse({ tokens_ia_mes: 2_500_000 }).success).toBe(true);
    expect(COLUNAS_DO_PLANO).toContain("tokens_ia_mes");
  });
});
