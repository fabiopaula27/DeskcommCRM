import { describe, expect, it } from "vitest";

import { esquemaDoServico } from "./vocabulario";

const BASE = { nome: "Pacote de tokens", preco_cents: 4990, cobranca: "unica", parcelas_max: 3, efeito: "tokens", tokens_quantidade: 1_000_000 };

describe("esquemaDoServico", () => {
  it("aceita o serviço de tokens válido", () => {
    expect(esquemaDoServico.parse(BASE)).toMatchObject({ parcelas_max: 3, tokens_quantidade: 1_000_000, organizacao_alvo: null, descricao: null });
  });

  it("recusa tokens sem quantidade", () => {
    expect(esquemaDoServico.safeParse({ ...BASE, tokens_quantidade: null }).success).toBe(false);
    const { tokens_quantidade: _q, ...sem } = BASE;
    expect(esquemaDoServico.safeParse(sem).success).toBe(false);
  });

  it("força parcelas_max 1 em mensal", () => {
    expect(esquemaDoServico.parse({ ...BASE, cobranca: "mensal", parcelas_max: 6 }).parcelas_max).toBe(1);
  });

  it("recusa preço não inteiro, zero ou acima do teto", () => {
    expect(esquemaDoServico.safeParse({ ...BASE, preco_cents: 10.5 }).success).toBe(false);
    expect(esquemaDoServico.safeParse({ ...BASE, preco_cents: 0 }).success).toBe(false);
    expect(esquemaDoServico.safeParse({ ...BASE, preco_cents: 100_000_001 }).success).toBe(false);
  });

  it("efeito que não é tokens descarta a quantidade", () => {
    expect(esquemaDoServico.parse({ ...BASE, efeito: "outro" }).tokens_quantidade).toBeNull();
  });

  it("recusa campo desconhecido (currency é fixo no banco)", () => {
    expect(esquemaDoServico.safeParse({ ...BASE, currency: "USD" }).success).toBe(false);
  });
});
