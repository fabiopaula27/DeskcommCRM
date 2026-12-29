import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AdaptadorDeCobranca } from "@/lib/cobranca/provedores/contrato";
import { argumentos, bancoFalso, operacao, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { cancelarContratacao, reconciliarPagamento } from "./reconciliar";

const ORG = "11111111-1111-4111-8111-111111111111";
const ler = vi.fn<AdaptadorDeCobranca["lerPagamentoAvulso"]>();
const deps = { adaptadorDe: () => ({ lerPagamentoAvulso: ler }) as unknown as AdaptadorDeCobranca, agora: () => new Date("2026-02-01T12:00:00Z") };

interface Estado {
  pagamento: Record<string, unknown>;
  contratacao: Record<string, unknown>;
}
let estado: Estado;

/** Banco com estado: a guarda `efeito_aplicado_em is null` responde como o Postgres (só a 1ª ganha). */
function banco() {
  return bancoFalso((c: Cadeia): Resposta => {
    const op = operacao(c);
    if (c.tabela === "cobranca_servicos_pagamentos") {
      if (op === "select") return { data: { ...estado.pagamento } };
      if (op === "update") {
        const patch = argumentos(c, "update")?.[0] as Record<string, unknown>;
        const guarda = c.passos.some((p) => p.metodo === "is" && p.args[0] === "efeito_aplicado_em");
        if (guarda && estado.pagamento.efeito_aplicado_em !== null) return { data: [] };
        estado.pagamento = { ...estado.pagamento, ...patch };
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
  });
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
  ler.mockResolvedValue("pago");
});

const creditos = (b: ReturnType<typeof banco>) => b.cadeias.filter((c) => c.tabela === "cobranca_tokens_extras" && operacao(c) === "insert");

describe("reconciliarPagamento", () => {
  it("pago aplica tokens uma vez — duas chamadas seguidas → 1 insert", async () => {
    const b = banco();
    expect(await reconciliarPagamento(b.cliente as never, "p-1", deps)).toBe("pago");
    expect(await reconciliarPagamento(b.cliente as never, "p-1", deps)).toBe("pago");
    expect(creditos(b)).toHaveLength(1);
    expect(argumentos(creditos(b)[0]!, "insert")?.[0]).toMatchObject({ organization_id: ORG, quantidade: 5000, origem: "servico", motivo: "servico:c-1" });
    expect(estado.contratacao.situacao).toBe("concluida");
    expect(ler).toHaveBeenCalledTimes(1);
  });

  it("aplica o efeito uma vez com duas reconciliações concorrentes", async () => {
    const b = banco();
    await Promise.all([reconciliarPagamento(b.cliente as never, "p-1", deps), reconciliarPagamento(b.cliente as never, "p-1", deps)]);
    expect(creditos(b)).toHaveLength(1);
  });

  it("outro pago abre aviso com ref_kind servico_contratado", async () => {
    estado.contratacao = contratacao({ efeito: "outro", tokens_snapshot: null });
    const b = banco();
    await reconciliarPagamento(b.cliente as never, "p-1", deps);
    const aviso = b.cadeias.find((c) => c.tabela === "agent_inbox_items");
    expect(argumentos(aviso!, "insert")?.[0]).toMatchObject({ organization_id: ORG, kind: "cobranca", ref_kind: "servico_contratado", ref_id: "c-1" });
    expect(creditos(b)).toHaveLength(0);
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

  it("falha ao aplicar devolve a guarda para a próxima tentativa", async () => {
    estado.contratacao = contratacao({ tokens_snapshot: null });
    await expect(reconciliarPagamento(banco().cliente as never, "p-1", deps)).rejects.toThrow();
    expect(estado.pagamento.efeito_aplicado_em).toBeNull();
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
