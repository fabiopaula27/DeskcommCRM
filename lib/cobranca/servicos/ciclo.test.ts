import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AdaptadorDeCobranca, EstadoDoPagamentoAvulso } from "@/lib/cobranca/provedores/contrato";
import { bancoFalso, operacao, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { DIAS_DE_ANTECEDENCIA, DIAS_DE_TOLERANCIA, rodarCicloDeServicos } from "./ciclo";

type Linha = Record<string, unknown>;
const ORG = "11111111-1111-4111-8111-111111111111";
let tabelas: Record<string, Linha[]>;
let seq = 0;

/** Um PostgREST em memória: eq/in/is/lt filtram; update devolve as linhas tocadas; o unique do ciclo dá 23505. */
function responder(c: Cadeia): Resposta {
  const linhas = (tabelas[c.tabela] ??= []);
  const passa = (l: Linha) =>
    c.passos.every((p) => {
      const [col, v] = p.args as [string, unknown];
      if (p.metodo === "eq") return l[col] === v;
      if (p.metodo === "in") return (v as unknown[]).includes(l[col]);
      if (p.metodo === "is") return l[col] === v;
      if (p.metodo === "neq") return l[col] !== v;
      if (p.metodo === "lt") return String(l[col]) < String(v);
      if (p.metodo === "gt") return String(l[col]) > String(v);
      // Só o filtro que o ciclo usa: pendente, ou pago com o efeito por aplicar.
      if (p.metodo === "or") return l.situacao === "pendente" || (l.situacao === "pago" && l.efeito_aplicado_em === null);
      return true;
    });
  const op = operacao(c);
  if (op === "insert") {
    const nova = { id: `id-${++seq}`, ...(c.passos.find((p) => p.metodo === "insert")!.args[0] as Linha) };
    if (c.tabela === "cobranca_servicos_pagamentos" && linhas.some((l) => l.contratacao_id === nova.contratacao_id && l.vencimento === nova.vencimento && l.situacao !== "encerrado")) {
      return { error: { code: "23505", message: "dup" } };
    }
    linhas.push(nova);
    return { data: nova };
  }
  if (op === "update") {
    const patch = c.passos.find((p) => p.metodo === "update")!.args[0] as Linha;
    const tocadas = linhas.filter(passa);
    tocadas.forEach((l) => Object.assign(l, patch));
    return { data: tocadas.map((l) => ({ ...l })) };
  }
  let r = linhas.filter(passa).map((l) => ({ ...l }));
  const ordem = c.passos.find((p) => p.metodo === "order");
  if (ordem) {
    const [col, o] = ordem.args as [string, { ascending?: boolean } | undefined];
    const sentido = o?.ascending === false ? -1 : 1;
    r = r.sort((a, b) => sentido * String(a[col]).localeCompare(String(b[col])));
  }
  const limite = c.passos.find((p) => p.metodo === "limit");
  if (limite) r = r.slice(0, limite.args[0] as number);
  return { data: r };
}

const iniciar = vi.fn<AdaptadorDeCobranca["iniciarPagamentoAvulso"]>();
let estadoNoProvedor: EstadoDoPagamentoAvulso;
/** O reconciliar real aplica efeito; aqui só o que o ciclo precisa ver: pago reativa e avança o mês. */
const reconciliar = vi.fn(async (_admin: unknown, id: string): Promise<EstadoDoPagamentoAvulso> => {
  const p = tabelas.cobranca_servicos_pagamentos!.find((l) => l.id === id)!;
  if (estadoNoProvedor === "encerrado") p.situacao = "encerrado";
  if (estadoNoProvedor !== "pago") return estadoNoProvedor;
  p.situacao = "pago";
  const c = tabelas.cobranca_servicos_contratacoes!.find((l) => l.id === p.contratacao_id)!;
  c.situacao = "ativa";
  return "pago";
});

function contratacao(o: Linha = {}): Linha {
  return {
    id: "c-1", organization_id: ORG, servico_id: "s-1", situacao: "ativa", cobranca: "mensal", efeito: "tokens",
    nome_snapshot: "Plano extra", preco_cents_snapshot: 4990, tokens_snapshot: 100, parcelas: 1,
    proximo_vencimento: "2026-02-10", cancelar_no_fim: false, entregue_em: null, created_at: "x", ...o,
  };
}
const pagoAnterior = (o: Linha = {}): Linha => ({
  id: "p-0", organization_id: ORG, contratacao_id: "c-1", provedor: "asaas", cliente_ref: "cus_1", pagamento_ref: "pay_0",
  valor_cents: 4990, vencimento: "2026-01-10", situacao: "pago", efeito_aplicado_em: "x", ...o,
});

const rodar = (dia: string, tamanhoDaPagina?: number) => {
  const banco = bancoFalso(responder);
  return rodarCicloDeServicos(banco.cliente as never, {
    tamanhoDaPagina,
    agora: () => new Date(`${dia}T15:00:00Z`),
    adaptadorDe: () => ({ iniciarPagamentoAvulso: iniciar }) as unknown as AdaptadorDeCobranca,
    reconciliar: reconciliar as never,
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  seq = 0;
  estadoNoProvedor = "pendente";
  tabelas = { cobranca_servicos_contratacoes: [contratacao()], cobranca_servicos_pagamentos: [pagoAnterior()], agent_inbox_items: [] };
  iniciar.mockImplementation(async (p) => ({ pagamentoRef: `pay_${p.vencimento}`, url: "https://pay" }));
});

describe("rodarCicloDeServicos", () => {
  it("constantes: 3 dias antes, 7 de tolerância", () => {
    expect([DIAS_DE_ANTECEDENCIA, DIAS_DE_TOLERANCIA]).toEqual([3, 7]);
  });

  it("gera a cobrança 3 dias antes e não 4", async () => {
    expect((await rodar("2026-02-06")).cobrancasGeradas).toBe(0);
    expect(iniciar).not.toHaveBeenCalled();
    expect((await rodar("2026-02-07")).cobrancasGeradas).toBe(1);
    expect(iniciar).toHaveBeenCalledOnce();
    expect(iniciar.mock.calls[0]![0]).toMatchObject({ clienteRef: "cus_1", vencimento: "2026-02-10", chaveIdempotencia: "servico:c-1:2026-02-10", parcelas: 1 });
  });

  it("não gera duas vezes no mesmo ciclo", async () => {
    await rodar("2026-02-08");
    expect((await rodar("2026-02-08")).cobrancasGeradas).toBe(0);
    expect(iniciar).toHaveBeenCalledOnce();
    expect(tabelas.cobranca_servicos_pagamentos!.filter((p) => p.vencimento === "2026-02-10")).toHaveLength(1);
  });

  it("suspende no 8º dia, não no 7º, e avisa na Central", async () => {
    await rodar("2026-02-08");
    expect((await rodar("2026-02-17")).suspensas).toBe(0);
    expect(tabelas.cobranca_servicos_contratacoes![0]!.situacao).toBe("ativa");
    expect((await rodar("2026-02-18")).suspensas).toBe(1);
    expect(tabelas.cobranca_servicos_contratacoes![0]!.situacao).toBe("suspensa");
    expect(tabelas.agent_inbox_items![0]).toMatchObject({ kind: "cobranca", ref_kind: "servico_suspenso", ref_id: "c-1", organization_id: ORG });
  });

  it("pagar depois da suspensão reativa", async () => {
    await rodar("2026-02-08");
    await rodar("2026-02-18");
    estadoNoProvedor = "pago";
    const r = await rodar("2026-02-20");
    expect(r.reativadas).toBe(1);
    expect(tabelas.cobranca_servicos_contratacoes![0]!.situacao).toBe("ativa");
  });

  it("cancelar_no_fim encerra no vencimento sem gerar cobrança", async () => {
    tabelas.cobranca_servicos_contratacoes = [contratacao({ cancelar_no_fim: true })];
    expect((await rodar("2026-02-09")).encerradas).toBe(0);
    const r = await rodar("2026-02-10");
    expect(r.encerradas).toBe(1);
    expect(tabelas.cobranca_servicos_contratacoes[0]!.situacao).toBe("cancelada");
    expect(iniciar).not.toHaveBeenCalled();
  });

  it("mensal cobra o snapshot mesmo com o serviço arquivado e o preço mudado", async () => {
    tabelas.cobranca_servicos = [{ id: "s-1", preco_cents: 99900, arquivado_em: "2026-01-20T00:00:00Z" }];
    await rodar("2026-02-07");
    expect(iniciar.mock.calls[0]![0].valorCents).toBe(4990);
    expect(tabelas.cobranca_servicos_pagamentos!.find((p) => p.vencimento === "2026-02-10")).toMatchObject({ valor_cents: 4990 });
  });

  it("falha do provedor numa contratação não interrompe as outras", async () => {
    tabelas.cobranca_servicos_contratacoes = [contratacao(), contratacao({ id: "c-2" })];
    tabelas.cobranca_servicos_pagamentos!.push(pagoAnterior({ id: "p-x", contratacao_id: "c-2" }));
    iniciar.mockRejectedValueOnce(new Error("provedor fora"));
    const r = await rodar("2026-02-07");
    expect(r.falhas).toBe(1);
    expect(r.cobrancasGeradas).toBe(1);
  });

  it("cobrança do ciclo encerrada (sessão expirada) dá lugar a outra no MESMO vencimento, com chave nova", async () => {
    await rodar("2026-02-08");
    estadoNoProvedor = "encerrado";
    const r = await rodar("2026-02-09");
    expect(r.cobrancasGeradas).toBe(1);
    expect(iniciar).toHaveBeenCalledTimes(2);
    expect(iniciar.mock.calls[1]![0]).toMatchObject({ vencimento: "2026-02-10", chaveIdempotencia: "servico:c-1:2026-02-10:1" });
    const doCiclo = tabelas.cobranca_servicos_pagamentos!.filter((p) => p.vencimento === "2026-02-10");
    expect(doCiclo.map((p) => p.situacao)).toEqual(["encerrado", "pendente"]);
  });

  it("mensalidade sem pagamento do vencimento suspende passada a tolerância, mesmo com a cobrança encerrada", async () => {
    await rodar("2026-02-08");
    estadoNoProvedor = "encerrado";
    iniciar.mockRejectedValue(new Error("provedor fora"));
    expect((await rodar("2026-02-18")).suspensas).toBe(1);
    expect(tabelas.cobranca_servicos_contratacoes![0]!.situacao).toBe("suspensa");
  });

  it("pagina além do tamanho da página: todas as contratações são cobradas", async () => {
    tabelas.cobranca_servicos_contratacoes = [contratacao(), contratacao({ id: "c-2" }), contratacao({ id: "c-3" })];
    tabelas.cobranca_servicos_pagamentos!.push(pagoAnterior({ id: "p-x", contratacao_id: "c-2" }), pagoAnterior({ id: "p-y", contratacao_id: "c-3" }));
    const r = await rodar("2026-02-07", 1);
    expect(r.cobrancasGeradas).toBe(3);
  });
});
