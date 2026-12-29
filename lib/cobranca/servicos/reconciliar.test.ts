import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AdaptadorDeCobranca } from "@/lib/cobranca/provedores/contrato";
import { argumentos, bancoFalso, operacao, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { cancelarContratacao, reconciliarPagamento, reconciliarPagamentosDaOrg } from "./reconciliar";

const ORG = "11111111-1111-4111-8111-111111111111";
const ler = vi.fn<AdaptadorDeCobranca["lerPagamentoAvulso"]>();
const deps = { adaptadorDe: () => ({ lerPagamentoAvulso: ler }) as unknown as AdaptadorDeCobranca, agora: () => new Date("2026-02-01T12:00:00Z") };

interface Estado {
  pagamento: Record<string, unknown>;
  contratacao: Record<string, unknown>;
}
let estado: Estado;

/**
 * Banco com estado. A RPC `fn_aplicar_efeito_do_servico` faz, como no Postgres,
 * guarda + crédito + avanço numa transação só: ou tudo, ou nada.
 */
let creditos = 0;
let rpcFalha = false;
function banco() {
  return bancoFalso(
    (c: Cadeia): Resposta => {
      const op = operacao(c);
      if (c.tabela === "cobranca_servicos_pagamentos") {
        if (op === "select") {
          const lista = c.passos.some((p) => p.metodo === "maybeSingle") ? { ...estado.pagamento } : [{ ...estado.pagamento }];
          return { data: lista };
        }
        if (op === "update") {
          estado.pagamento = { ...estado.pagamento, ...(argumentos(c, "update")?.[0] as object) };
          return { data: [{ id: estado.pagamento.id }] };
        }
      }
      if (c.tabela === "cobranca_servicos_contratacoes") {
        if (op === "select") return { data: { ...estado.contratacao } };
        if (op === "update") {
          estado.contratacao = { ...estado.contratacao, ...(argumentos(c, "update")?.[0] as object) };
          return { data: [{ id: estado.contratacao.id }] };
        }
      }
      return {};
    },
    (nome): Resposta => {
      if (nome !== "fn_aplicar_efeito_do_servico") return {};
      if (rpcFalha) return { error: { code: "40001", message: "falhou" } };
      if (estado.pagamento.efeito_aplicado_em !== null) return { data: "ja_aplicado" };
      const c = estado.contratacao;
      if (c.efeito === "tokens" && !c.tokens_snapshot) return { error: { code: "22023", message: "servico_tokens_sem_quantidade" } };
      estado.pagamento = { ...estado.pagamento, situacao: "pago", efeito_aplicado_em: "agora" };
      if (c.efeito === "tokens") creditos += 1;
      estado.contratacao = c.cobranca === "mensal"
        ? { ...c, situacao: "ativa", proximo_vencimento: "2026-02-28" }
        : { ...c, situacao: c.efeito === "usuario_adicional" ? "ativa" : "concluida" };
      return { data: "aplicado" };
    },
  );
}

const contratacao = (o: Record<string, unknown> = {}) => ({
  id: "c-1", organization_id: ORG, servico_id: "s-1", situacao: "aguardando_pagamento", cobranca: "unica", efeito: "tokens",
  nome_snapshot: "Pacote", preco_cents_snapshot: 1000, tokens_snapshot: 5000, parcelas: 1, proximo_vencimento: null,
  cancelar_no_fim: false, entregue_em: null, created_at: "x", criado_por: "u-1", ...o,
});
const pagamento = (o: Record<string, unknown> = {}) => ({
  id: "p-1", organization_id: ORG, contratacao_id: "c-1", provedor: "stripe", pagamento_ref: "cs_1", url: null,
  valor_cents: 1000, vencimento: "2026-01-31", situacao: "pendente", efeito_aplicado_em: null, ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  estado = { pagamento: pagamento(), contratacao: contratacao() };
  creditos = 0;
  rpcFalha = false;
  ler.mockResolvedValue("pago");
});


describe("reconciliarPagamento", () => {
  it("pago aplica tokens uma vez pela RPC atômica — duas chamadas seguidas → 1 crédito", async () => {
    const b = banco();
    expect(await reconciliarPagamento(b.cliente as never, "p-1", deps)).toBe("pago");
    expect(await reconciliarPagamento(b.cliente as never, "p-1", deps)).toBe("pago");
    expect(creditos).toBe(1);
    expect(b.rpcs[0]).toEqual({ nome: "fn_aplicar_efeito_do_servico", args: { p_pagamento: "p-1" } });
    // Nada de escrita solta: o crédito e o avanço só saem pela RPC.
    expect(b.cadeias.some((c) => c.tabela === "cobranca_tokens_extras")).toBe(false);
    expect(estado.contratacao.situacao).toBe("concluida");
    expect(ler).toHaveBeenCalledTimes(1);
  });

  it("aplica o efeito uma vez com duas reconciliações concorrentes", async () => {
    const b = banco();
    await Promise.all([reconciliarPagamento(b.cliente as never, "p-1", deps), reconciliarPagamento(b.cliente as never, "p-1", deps)]);
    expect(creditos).toBe(1);
  });

  it("outro pago abre aviso com ref_kind servico_contratado", async () => {
    estado.contratacao = contratacao({ efeito: "outro", tokens_snapshot: null });
    const b = banco();
    await reconciliarPagamento(b.cliente as never, "p-1", deps);
    const aviso = b.cadeias.find((c) => c.tabela === "agent_inbox_items");
    expect(argumentos(aviso!, "insert")?.[0]).toMatchObject({ organization_id: ORG, kind: "cobranca", ref_kind: "servico_contratado", ref_id: "c-1" });
    expect(creditos).toBe(0);
  });

  it("mensal pago fica ativa com proximo_vencimento + 1 mês (31/01 → 28/02)", async () => {
    estado.contratacao = contratacao({ cobranca: "mensal" });
    await reconciliarPagamento(banco().cliente as never, "p-1", deps);
    expect(estado.contratacao).toMatchObject({ situacao: "ativa", proximo_vencimento: "2026-02-28" });
  });

  it("usuario_adicional único vira assento permanente (ativa)", async () => {
    estado.contratacao = contratacao({ efeito: "usuario_adicional", tokens_snapshot: null });
    await reconciliarPagamento(banco().cliente as never, "p-1", deps);
    expect(estado.contratacao.situacao).toBe("ativa");
  });

  it("pendente não muda nada; encerrado numa 1ª cobrança cancela a contratação", async () => {
    ler.mockResolvedValueOnce("pendente");
    const b = banco();
    expect(await reconciliarPagamento(b.cliente as never, "p-1", deps)).toBe("pendente");
    expect(b.cadeias.some((c) => operacao(c) === "update")).toBe(false);
    ler.mockResolvedValueOnce("encerrado");
    expect(await reconciliarPagamento(banco().cliente as never, "p-1", deps)).toBe("encerrado");
    expect(estado.contratacao.situacao).toBe("cancelada");
  });

  it("falha ao aplicar não deixa meio efeito: pagamento segue sem efeito e contratação aguardando", async () => {
    rpcFalha = true;
    await expect(reconciliarPagamento(banco().cliente as never, "p-1", deps)).rejects.toThrow();
    expect(estado.pagamento.efeito_aplicado_em).toBeNull();
    expect(estado.contratacao.situacao).toBe("aguardando_pagamento");
    expect(creditos).toBe(0);
  });

  it("pago com efeito ainda não aplicado é aplicado sem reler o provedor", async () => {
    estado.pagamento = pagamento({ situacao: "pago", efeito_aplicado_em: null });
    expect(await reconciliarPagamento(banco().cliente as never, "p-1", deps)).toBe("pago");
    expect(ler).not.toHaveBeenCalled();
    expect(creditos).toBe(1);
  });

  it("reconciliarPagamentosDaOrg relê pendentes E pagos sem efeito", async () => {
    const b = banco();
    await reconciliarPagamentosDaOrg(b.cliente as never, ORG, deps);
    const lista = b.cadeias.find((c) => c.tabela === "cobranca_servicos_pagamentos" && c.passos.some((p) => p.metodo === "or"));
    expect(argumentos(lista!, "or")?.[0]).toBe("situacao.eq.pendente,and(situacao.eq.pago,efeito_aplicado_em.is.null)");
  });

  it("encerrado numa mensalidade ATIVA não cancela (o ciclo cobra de novo ou suspende)", async () => {
    estado.contratacao = contratacao({ cobranca: "mensal", situacao: "ativa" });
    ler.mockResolvedValueOnce("encerrado");
    expect(await reconciliarPagamento(banco().cliente as never, "p-1", deps)).toBe("encerrado");
    expect(estado.pagamento.situacao).toBe("encerrado");
    expect(estado.contratacao.situacao).toBe("ativa");
  });
});

describe("cancelarContratacao", () => {
  it("mensal ativa → cancelar_no_fim; aguardando → cancelada; concluída → nao_cancelavel", async () => {
    estado.contratacao = contratacao({ cobranca: "mensal", situacao: "ativa" });
    expect(await cancelarContratacao(banco().cliente as never, { contratacaoId: "c-1", orgId: ORG })).toBe("ok");
    expect(estado.contratacao.cancelar_no_fim).toBe(true);
    estado.contratacao = contratacao();
    expect(await cancelarContratacao(banco().cliente as never, { contratacaoId: "c-1", orgId: ORG })).toBe("ok");
    expect(estado.contratacao.situacao).toBe("cancelada");
    estado.contratacao = contratacao({ situacao: "concluida" });
    expect(await cancelarContratacao(banco().cliente as never, { contratacaoId: "c-1", orgId: null })).toBe("nao_cancelavel");
  });
});

describe("cancelarContratacao — cobrança no provedor", () => {
  it("cancelar enquanto aguarda pagamento expira a cobrança no provedor e encerra o pagamento", async () => {
    const expirar = vi.fn<AdaptadorDeCobranca["expirarSessao"]>().mockResolvedValue(undefined);
    const adaptadorDe = () => ({ expirarSessao: expirar }) as unknown as AdaptadorDeCobranca;
    expect(await cancelarContratacao(banco().cliente as never, { contratacaoId: "c-1", orgId: ORG }, { adaptadorDe })).toBe("ok");
    expect(expirar).toHaveBeenCalledWith("cs_1");
    expect(estado.pagamento.situacao).toBe("encerrado");
  });

  it("falha do provedor ao expirar não impede o cancelamento", async () => {
    const expirar = vi.fn<AdaptadorDeCobranca["expirarSessao"]>().mockRejectedValue(new Error("fora do ar"));
    const adaptadorDe = () => ({ expirarSessao: expirar }) as unknown as AdaptadorDeCobranca;
    expect(await cancelarContratacao(banco().cliente as never, { contratacaoId: "c-1", orgId: ORG }, { adaptadorDe })).toBe("ok");
    expect(estado.contratacao.situacao).toBe("cancelada");
  });
});
