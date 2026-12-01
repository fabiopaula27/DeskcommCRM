import { describe, expect, it } from "vitest";

import { edicaoDoItemSchema, precoInicial, subtotalDoItem, totalDosItens, type ItemDoNegocio } from "./produtos-do-negocio";

const item = (p: Partial<ItemDoNegocio>): ItemDoNegocio => ({
  id: "i",
  lead_id: "l",
  product_id: "p",
  nome: "Vidro",
  tipo_de_preco: "fixo",
  quantidade: 1,
  preco_unit_cents: 1000,
  desconto_cents: 0,
  vendido: false,
  created_at: "2026-12-01",
  ...p,
});

describe("produtos do negócio", () => {
  it("preço inicial: fixo usa o do produto; sob orçamento fica a definir; valor digitado vence", () => {
    expect(precoInicial({ preco_cents: 45000, tipo_de_preco: "fixo" }, undefined)).toBe(45000);
    expect(precoInicial({ preco_cents: 0, tipo_de_preco: "orcamento" }, undefined)).toBeNull();
    expect(precoInicial({ preco_cents: 0, tipo_de_preco: "orcamento" }, 120000)).toBe(120000);
    expect(precoInicial({ preco_cents: 45000, tipo_de_preco: "fixo" }, 40000)).toBe(40000);
  });

  it("subtotal = quantidade × preço − desconto; a definir é null; nunca negativo", () => {
    expect(subtotalDoItem({ quantidade: 2, preco_unit_cents: 45000, desconto_cents: 5000 })).toBe(85000);
    expect(subtotalDoItem({ quantidade: 1, preco_unit_cents: null, desconto_cents: 0 })).toBeNull();
    expect(subtotalDoItem({ quantidade: 1, preco_unit_cents: 100, desconto_cents: 500 })).toBe(0);
  });

  it("total soma só o que tem preço e conta os itens a definir; vendido à parte", () => {
    const r = totalDosItens([
      item({ quantidade: 2, preco_unit_cents: 45000 }),
      item({ tipo_de_preco: "orcamento", preco_unit_cents: null }),
      item({ preco_unit_cents: 10000, vendido: true }),
    ]);
    expect(r).toEqual({ totalCents: 100000, aDefinir: 1, vendidoCents: 10000 });
  });

  it("edição: pelo menos um campo; preço pode voltar a ser 'a definir'", () => {
    expect(edicaoDoItemSchema.safeParse({}).success).toBe(false);
    expect(edicaoDoItemSchema.safeParse({ preco_unit_cents: null }).success).toBe(true);
    expect(edicaoDoItemSchema.safeParse({ quantidade: 0 }).success).toBe(false);
  });
});
