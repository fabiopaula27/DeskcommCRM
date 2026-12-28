import { describe, expect, it } from "vitest";

import { PERMISSOES_PADRAO, normalizarPermissoes, systemAgentInputSchema } from "./config";
import { ferramentasPermitidas } from "./regras";
import { planejarProdutos, type ProdutoDoCatalogo } from "./produtos";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";
const DESCONHECIDO = "99999999-9999-4999-8999-999999999999";

const catalogo: ProdutoDoCatalogo[] = [
  { id: P1, nome: "Armário", preco_cents: 30000, tipo_de_preco: "fixo" },
  { id: P2, nome: "Bancada", preco_cents: 60000, tipo_de_preco: "fixo" },
  { id: P3, nome: "Projeto", preco_cents: 0, tipo_de_preco: "orcamento" },
];

describe("permissões: produtos e produtos_fonte", () => {
  it("padrão: produtos desligado, fonte conversa", () => {
    expect(PERMISSOES_PADRAO.produtos).toBe(false);
    expect(PERMISSOES_PADRAO.produtos_fonte).toBe("conversa");
  });
  it("schema aceita as chaves novas e tolera ausência", () => {
    const base = { name: "a", instructions: "", pipeline_ids: [] };
    const sem = systemAgentInputSchema.parse({ ...base, permissions: { nota: true } });
    expect(sem.permissions.produtos).toBe(false);
    expect(sem.permissions.produtos_fonte).toBe("conversa");
    const com = systemAgentInputSchema.parse({ ...base, permissions: { produtos: true, produtos_fonte: "midia" } });
    expect(com.permissions.produtos).toBe(true);
    expect(com.permissions.produtos_fonte).toBe("midia");
    expect(systemAgentInputSchema.safeParse({ ...base, permissions: { produtos_fonte: "x" } }).success).toBe(false);
  });
  it("normalização do banco tolera ausência e lixo", () => {
    expect(normalizarPermissoes(null)).toEqual(PERMISSOES_PADRAO);
    expect(normalizarPermissoes({ nota: false })).toEqual({ ...PERMISSOES_PADRAO, nota: false });
    const lixo = normalizarPermissoes({ produtos: "sim", produtos_fonte: 3 });
    expect(lixo.produtos).toBe(false);
    expect(lixo.produtos_fonte).toBe("conversa");
    expect(normalizarPermissoes({ produtos: true, produtos_fonte: "ambos" })).toMatchObject({ produtos: true, produtos_fonte: "ambos" });
  });
  it("ferramenta só com produtos ligado", () => {
    expect(ferramentasPermitidas(PERMISSOES_PADRAO)).not.toContain("preencher_produtos");
    expect(ferramentasPermitidas({ ...PERMISSOES_PADRAO, produtos: true })).toContain("preencher_produtos");
  });
});

describe("planejarProdutos", () => {
  it("cria itens com preço do catálogo, pedido explícito e a definir", () => {
    const r = planejarProdutos({
      pedidos: [{ product_id: P1, quantidade: 2 }, { product_id: P2, preco_unit_cents: 50000 }, { product_id: P3 }],
      catalogo,
      existentes: [],
      valorAtualCents: null,
    });
    expect(r.novos.map((n) => [n.product_id, n.quantidade, n.preco_unit_cents])).toEqual([
      [P1, 2, 30000],
      [P2, 1, 50000],
      [P3, 1, null],
    ]);
    expect(r.novoValorCents).toBe(110000);
  });
  it("não duplica product_id já no negócio nem repetido no pedido", () => {
    const r = planejarProdutos({
      pedidos: [{ product_id: P1 }, { product_id: P1 }, { product_id: P2 }],
      catalogo,
      existentes: [{ product_id: P2, quantidade: 1, preco_unit_cents: 60000, desconto_cents: 0, vendido: false }],
      valorAtualCents: 60000,
    });
    expect(r.novos.map((n) => n.product_id)).toEqual([P1]);
    expect(r.jaNoNegocio).toEqual([P2]);
    expect(r.novoValorCents).toBe(90000);
  });
  it("não sobrescreve valor digitado à mão", () => {
    const r = planejarProdutos({
      pedidos: [{ product_id: P1 }],
      catalogo,
      existentes: [{ product_id: P2, quantidade: 1, preco_unit_cents: 60000, desconto_cents: 0, vendido: false }],
      valorAtualCents: 500000,
    });
    expect(r.novos).toHaveLength(1);
    expect(r.novoValorCents).toBeNull();
  });
  it("atualiza quando valor é 0", () => {
    const r = planejarProdutos({ pedidos: [{ product_id: P1 }], catalogo, existentes: [], valorAtualCents: 0 });
    expect(r.novoValorCents).toBe(30000);
  });
  it("produto desconhecido (outra org/inativo) é ignorado e citado", () => {
    const r = planejarProdutos({ pedidos: [{ product_id: DESCONHECIDO }], catalogo, existentes: [], valorAtualCents: null });
    expect(r.novos).toEqual([]);
    expect(r.ignorados).toEqual([DESCONHECIDO]);
    expect(r.novoValorCents).toBeNull();
  });
});
