/**
 * VOCABULÁRIO DO MENU SERVIÇOS (migration 9141; spec
 * docs/superpowers/specs/2026-12-29-menu-servicos-design.md).
 *
 * Os literais espelham os CHECKs de `cobranca_servicos`,
 * `cobranca_servicos_contratacoes` e `cobranca_servicos_pagamentos`. Fora do
 * "use client": a tela e as rotas importam daqui.
 */
import { z } from "zod";

export const SITUACOES_DA_CONTRATACAO = ["aguardando_pagamento", "ativa", "suspensa", "cancelada", "concluida"] as const;
export type SituacaoDaContratacao = (typeof SITUACOES_DA_CONTRATACAO)[number];

export const EFEITOS_DE_SERVICO = ["tokens", "usuario_adicional", "outro"] as const;
export type EfeitoDeServico = (typeof EFEITOS_DE_SERVICO)[number];

export const COBRANCAS_DE_SERVICO = ["unica", "mensal"] as const;
export type CobrancaDeServico = (typeof COBRANCAS_DE_SERVICO)[number];

export const SITUACOES_DO_PAGAMENTO = ["pendente", "pago", "encerrado"] as const;
export type SituacaoDoPagamento = (typeof SITUACOES_DO_PAGAMENTO)[number];

/** Teto de sanidade do preço: R$ 1.000.000,00. */
export const PRECO_MAXIMO_CENTS = 100_000_000;
/** Teto de tokens por serviço (o livro aceita até 1e15 por lançamento). */
export const TOKENS_MAXIMO = 1_000_000_000_000;

export interface Servico {
  id: string;
  nome: string;
  descricao: string | null;
  preco_cents: number;
  currency: "BRL";
  cobranca: CobrancaDeServico;
  parcelas_max: number;
  efeito: EfeitoDeServico;
  tokens_quantidade: number | null;
  organizacao_alvo: string | null;
  arquivado_em: string | null;
  created_at: string;
}

export interface Contratacao {
  id: string;
  organization_id: string;
  servico_id: string;
  situacao: SituacaoDaContratacao;
  cobranca: CobrancaDeServico;
  efeito: EfeitoDeServico;
  nome_snapshot: string;
  preco_cents_snapshot: number;
  tokens_snapshot: number | null;
  parcelas: number;
  proximo_vencimento: string | null;
  cancelar_no_fim: boolean;
  entregue_em: string | null;
  created_at: string;
}

export interface PagamentoDeServico {
  id: string;
  organization_id: string;
  contratacao_id: string;
  provedor: string;
  cliente_ref: string | null;
  pagamento_ref: string;
  url: string | null;
  valor_cents: number;
  vencimento: string;
  situacao: SituacaoDoPagamento;
  efeito_aplicado_em: string | null;
}

export const COLUNAS_DO_SERVICO =
  "id, nome, descricao, preco_cents, currency, cobranca, parcelas_max, efeito, tokens_quantidade, organizacao_alvo, arquivado_em, created_at";
export const COLUNAS_DA_CONTRATACAO =
  "id, organization_id, servico_id, situacao, cobranca, efeito, nome_snapshot, preco_cents_snapshot, tokens_snapshot, parcelas, proximo_vencimento, cancelar_no_fim, entregue_em, created_at";
export const COLUNAS_DO_PAGAMENTO =
  "id, organization_id, contratacao_id, provedor, cliente_ref, pagamento_ref, url, valor_cents, vencimento, situacao, efeito_aplicado_em";

const camposDoServico = z.object({
  nome: z.string().trim().min(1).max(120),
  descricao: z.string().trim().max(2000).nullable().optional(),
  preco_cents: z.number().int().min(1).max(PRECO_MAXIMO_CENTS),
  cobranca: z.enum(COBRANCAS_DE_SERVICO),
  parcelas_max: z.number().int().min(1).max(12).default(1),
  efeito: z.enum(EFEITOS_DE_SERVICO),
  tokens_quantidade: z.number().int().min(1).max(TOKENS_MAXIMO).nullable().optional(),
  organizacao_alvo: z.string().uuid().nullable().optional(),
});

/**
 * A entrada de criação, já normalizada: mensal força `parcelas_max = 1`, efeito
 * que não é `tokens` zera a quantidade, descrição vazia vira null. Tokens sem
 * quantidade é recusado (o CHECK do banco recusaria do mesmo jeito).
 */
export const esquemaDoServico = camposDoServico
  .strict()
  .transform((e) => ({
    nome: e.nome,
    descricao: e.descricao ? e.descricao : null,
    preco_cents: e.preco_cents,
    cobranca: e.cobranca,
    parcelas_max: e.cobranca === "mensal" ? 1 : e.parcelas_max,
    efeito: e.efeito,
    tokens_quantidade: e.efeito === "tokens" ? (e.tokens_quantidade ?? null) : null,
    organizacao_alvo: e.organizacao_alvo ?? null,
  }))
  .refine((e) => e.efeito !== "tokens" || e.tokens_quantidade !== null, {
    message: "tokens_quantidade_obrigatoria",
    path: ["tokens_quantidade"],
  });
export type EntradaDoServico = z.output<typeof esquemaDoServico>;

/** Edição parcial: só os campos enviados. A coerência final é conferida contra a linha atual. */
export const esquemaDaEdicaoDoServico = camposDoServico.partial().strict();
export type EdicaoDoServico = z.output<typeof esquemaDaEdicaoDoServico>;
