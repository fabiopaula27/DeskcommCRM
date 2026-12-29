import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AdaptadorDeCobranca } from "@/lib/cobranca/provedores/contrato";
import { argumentos, bancoFalso, operacao, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { contratarServico } from "./contratar";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";
const SERVICO = {
  id: "33333333-3333-4333-8333-333333333333", nome: "Pacote", descricao: null, preco_cents: 10000, currency: "BRL",
  cobranca: "unica", parcelas_max: 3, efeito: "tokens", tokens_quantidade: 1000, organizacao_alvo: null, arquivado_em: null, created_at: "x",
};
const PEDIDO = {
  orgId: ORG, servicoId: SERVICO.id, parcelas: 3, documento: null, ator: "u-1",
  urlDeVolta: "https://crm.example.com/app/settings/servicos", chaveIdempotencia: "k-1",
};

const iniciar = vi.fn<AdaptadorDeCobranca["iniciarPagamentoAvulso"]>();
const garantir = vi.fn<AdaptadorDeCobranca["garantirCliente"]>();
const expirar = vi.fn<AdaptadorDeCobranca["expirarSessao"]>();
const ad = { iniciarPagamentoAvulso: iniciar, garantirCliente: garantir, expirarSessao: expirar } as unknown as AdaptadorDeCobranca;

let servico: Record<string, unknown> | null;
let jaTem: number;
let corrida: boolean;
let pagamentoFalha: boolean;
function montar(provedor: "stripe" | "asaas" | null = "stripe") {
  const banco = bancoFalso((c: Cadeia): Resposta => {
    if (c.tabela === "cobranca_servicos") return { data: servico };
    if (c.tabela === "cobranca_servicos_contratacoes" && operacao(c) === "select") {
      if (c.passos.some((p) => p.metodo === "maybeSingle")) return { data: { id: "c-viva" } };
      return { count: jaTem };
    }
    if (c.tabela === "cobranca_servicos_contratacoes" && operacao(c) === "insert") {
      return corrida ? { error: { code: "23505", message: "dup" } } : { data: { id: "c-novo" } };
    }
    if (c.tabela === "cobranca_servicos_pagamentos" && operacao(c) === "select") return { data: { url: "https://pay/viva" } };
    if (c.tabela === "cobranca_servicos_pagamentos" && operacao(c) === "insert" && pagamentoFalha) return { error: { code: "XX000", message: "caiu" } };
    if (c.tabela === "cobranca_assinaturas") return { data: { provedor: "stripe", provedor_cliente_id: "cus_1" } };
    if (c.tabela === "organizations") return { data: { legal_name: "Empresa", display_name: "Empresa" } };
    return {};
  });
  const deps = { adaptadorDe: () => ad, provedor: async () => provedor, emailDoAdmin: async () => "a@b.c", agora: () => new Date("2026-12-29T12:00:00Z") };
  return { banco, rodar: (p = PEDIDO) => contratarServico(banco.cliente as never, p, deps) };
}

beforeEach(() => {
  vi.clearAllMocks();
  servico = { ...SERVICO };
  jaTem = 0;
  corrida = false;
  pagamentoFalha = false;
  expirar.mockResolvedValue(undefined);
  iniciar.mockResolvedValue({ pagamentoRef: "cs_1", url: "https://pay/1" });
  garantir.mockResolvedValue("cus_novo");
});

describe("contratarServico", () => {
  it("recusa contratar serviço direcionado a outra org → not_found, sem tocar o provedor", async () => {
    servico = { ...SERVICO, organizacao_alvo: OUTRA };
    expect(await montar().rodar()).toEqual({ ok: false, codigo: "not_found" });
    expect(iniciar).not.toHaveBeenCalled();
  });

  it("sem provedor configurado → cobranca_nao_configurada", async () => {
    expect(await montar(null).rodar()).toEqual({ ok: false, codigo: "cobranca_nao_configurada" });
  });

  it("stripe força parcelas 1 — o adaptador recebe parcelas: 1 com pedido de 3", async () => {
    const { banco, rodar } = montar("stripe");
    expect(await rodar()).toEqual({ ok: true, contratacaoId: "c-novo", url: "https://pay/1" });
    expect(iniciar.mock.calls[0]![0]).toMatchObject({
      parcelas: 1, valorCents: 10000, vencimento: "2026-12-29", clienteRef: "cus_1",
      metadados: { contratacao_id: "c-novo", organization_id: ORG, tipo: "servico" },
    });
    const insercao = banco.cadeias.find((c) => c.tabela === "cobranca_servicos_contratacoes" && operacao(c) === "insert");
    expect(argumentos(insercao!, "insert")?.[0]).toMatchObject({ parcelas: 1, preco_cents_snapshot: 10000, tokens_snapshot: 1000, situacao: "aguardando_pagamento" });
    const pagamento = banco.cadeias.find((c) => c.tabela === "cobranca_servicos_pagamentos");
    expect(argumentos(pagamento!, "insert")?.[0]).toMatchObject({ provedor: "stripe", pagamento_ref: "cs_1", vencimento: "2026-12-29", situacao: "pendente" });
  });

  it("asaas mantém as parcelas e cria o cliente (com documento) quando a assinatura é de outro provedor", async () => {
    const { rodar } = montar("asaas");
    expect(await rodar({ ...PEDIDO, documento: null })).toEqual({ ok: false, codigo: "documento_obrigatorio" });
    expect(await rodar({ ...PEDIDO, documento: "529.982.247-25" })).toMatchObject({ ok: true });
    expect(garantir).toHaveBeenCalledWith(expect.objectContaining({ id: ORG, documento: "52998224725" }));
    expect(iniciar.mock.calls[0]![0]).toMatchObject({ parcelas: 3, clienteRef: "cus_novo" });
  });

  it("parcelas acima do máximo do serviço → parcelas_invalidas", async () => {
    expect(await montar().rodar({ ...PEDIDO, parcelas: 4 })).toEqual({ ok: false, codigo: "parcelas_invalidas" });
  });

  it("mensal já ativo → ja_contratado; única pode ser contratada de novo", async () => {
    servico = { ...SERVICO, cobranca: "mensal", parcelas_max: 1 };
    jaTem = 1;
    expect(await montar().rodar({ ...PEDIDO, parcelas: 1 })).toEqual({ ok: false, codigo: "ja_contratado", url: "https://pay/viva" });
    servico = { ...SERVICO };
    expect(await montar().rodar()).toMatchObject({ ok: true });
  });

  it("falha do provedor apaga a contratação e sobe o erro", async () => {
    iniciar.mockRejectedValueOnce(new Error("provedor fora"));
    const { banco, rodar } = montar();
    await expect(rodar()).rejects.toThrow("provedor fora");
    expect(banco.cadeias.some((c) => c.tabela === "cobranca_servicos_contratacoes" && operacao(c) === "delete")).toBe(true);
  });

  it("duas abas: o unique da mensalidade viva (23505) vira ja_contratado com o link da que ficou", async () => {
    servico = { ...SERVICO, cobranca: "mensal", parcelas_max: 1 };
    corrida = true;
    expect(await montar().rodar({ ...PEDIDO, parcelas: 1 })).toEqual({ ok: false, codigo: "ja_contratado", url: "https://pay/viva" });
    expect(iniciar).not.toHaveBeenCalled();
  });

  it("provedor criou a cobrança e o banco não gravou: expira no provedor antes de apagar a contratação", async () => {
    pagamentoFalha = true;
    const { banco, rodar } = montar();
    await expect(rodar()).rejects.toThrow("pagamento não gravado");
    expect(expirar).toHaveBeenCalledWith("cs_1");
    expect(banco.cadeias.some((c) => c.tabela === "cobranca_servicos_contratacoes" && operacao(c) === "delete")).toBe(true);
  });
});
