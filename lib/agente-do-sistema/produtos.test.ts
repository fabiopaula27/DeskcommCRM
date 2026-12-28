import { describe, expect, it } from "vitest";

import { PERMISSOES_PADRAO, normalizarPermissoes, systemAgentInputSchema } from "./config";
import { ferramentasPermitidas } from "./regras";
import { colapsarSemCatalogo, montarPedidos, notaDeSemCatalogo, planejarProdutos, type ProdutoDoCatalogo } from "./produtos";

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

describe("permissões: produtos_padrao_id", () => {
  it("padrão null; schema aceita uuid ou null; normalização derruba lixo", () => {
    expect(PERMISSOES_PADRAO.produtos_padrao_id).toBeNull();
    const base = { name: "a", instructions: "", pipeline_ids: [] };
    expect(systemAgentInputSchema.parse({ ...base, permissions: { produtos_padrao_id: P1 } }).permissions.produtos_padrao_id).toBe(P1);
    expect(systemAgentInputSchema.parse({ ...base, permissions: { produtos_padrao_id: null } }).permissions.produtos_padrao_id).toBeNull();
    expect(systemAgentInputSchema.parse({ ...base, permissions: {} }).permissions.produtos_padrao_id).toBeNull();
    expect(systemAgentInputSchema.safeParse({ ...base, permissions: { produtos_padrao_id: "x" } }).success).toBe(false);
    expect(normalizarPermissoes({ produtos_padrao_id: P1 }).produtos_padrao_id).toBe(P1);
    expect(normalizarPermissoes({ produtos_padrao_id: "x" }).produtos_padrao_id).toBeNull();
    expect(normalizarPermissoes({ produtos_padrao_id: 7 }).produtos_padrao_id).toBeNull();
  });
});

describe("colapsarSemCatalogo", () => {
  it("soma qtd × preço em UMA linha de quantidade 1 e lista os nomes", () => {
    const r = colapsarSemCatalogo(P1, [
      { nome: " espelho ", preco_unit_cents: 15000 },
      { nome: "moldura", preco_unit_cents: 2500, quantidade: 2 },
    ]);
    expect(r?.pedido).toEqual({ product_id: P1, quantidade: 1, preco_unit_cents: 20000 });
    expect(r?.nomes).toEqual(["espelho", "moldura"]);
    expect(notaDeSemCatalogo("Armário", r!.nomes)).toBe("Itens lançados em Armário: espelho, moldura");
  });
  it("lista vazia → null", () => {
    expect(colapsarSemCatalogo(P1, [])).toBeNull();
  });
  it("a linha colapsada entra no plano e o valor do negócio segue a regra de hoje", () => {
    const c = colapsarSemCatalogo(P1, [{ nome: "espelho", preco_unit_cents: 15000 }])!;
    const r = planejarProdutos({ pedidos: [c.pedido], catalogo, existentes: [], valorAtualCents: null });
    expect(r.novos.map((n) => [n.product_id, n.quantidade, n.preco_unit_cents])).toEqual([[P1, 1, 15000]]);
    expect(r.novoValorCents).toBe(15000);
    const digitado = planejarProdutos({ pedidos: [c.pedido], catalogo, existentes: [], valorAtualCents: 99900 });
    expect(digitado.novoValorCents).toBeNull();
  });
});

describe("montarPedidos (produto padrão)", () => {
  it("com itens sem catálogo, o padrão vindo em itens é descartado e vale a linha somada", () => {
    const r = montarPedidos(
      [{ product_id: P1, quantidade: 1 }, { product_id: P2, quantidade: 1 }],
      P1,
      [{ nome: "espelho", preco_unit_cents: 15000 }],
    );
    expect(r.pedidos).toEqual([
      { product_id: P2, quantidade: 1 },
      { product_id: P1, quantidade: 1, preco_unit_cents: 15000 },
    ]);
    expect(r.nomes).toEqual(["espelho"]);
  });
  it("item sem preço fica de fora; todos sem preço → nada a lançar", () => {
    const r = montarPedidos([], P1, [{ nome: "espelho" }, { nome: "moldura", preco_unit_cents: 2000 }]);
    expect(r.pedidos).toEqual([{ product_id: P1, quantidade: 1, preco_unit_cents: 2000 }]);
    expect(r.nomes).toEqual(["moldura"]);
    const vazio = montarPedidos([{ product_id: P2, quantidade: 1 }], P1, [{ nome: "espelho" }]);
    expect(vazio.pedidos).toEqual([{ product_id: P2, quantidade: 1 }]);
    expect(vazio.nomes).toEqual([]);
  });
  it("sem padrão: pedidos como vieram", () => {
    const r = montarPedidos([{ product_id: P1, quantidade: 1 }], null, [{ nome: "espelho", preco_unit_cents: 1 }]);
    expect(r.pedidos).toEqual([{ product_id: P1, quantidade: 1 }]);
    expect(r.nomes).toEqual([]);
  });
});
