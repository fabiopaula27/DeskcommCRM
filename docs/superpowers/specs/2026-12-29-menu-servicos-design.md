# Menu Serviços — design (Parte 3 da cobrança do revendedor)

## Por quê
O revendedor hoje negocia à mão o que vende além do plano (implantação, tokens,
usuário a mais). Quer que o cliente contrate sozinho, pelo CRM, pagando pela
Stripe ou pelo Asaas já configurados na instalação.

## O que o revendedor faz (Painel administrativo › Cobrança › aba "Serviços")
Cria, edita e arquiva serviços. Campos:
- Nome, descrição, preço (centavos, BRL).
- Cobrança: **única** (com nº máximo de parcelas, 1 = à vista; parcelas só no
  Asaas/cartão; na Stripe é sempre à vista) ou **mensal**. **Decisão:** no
  parcelado, o efeito (tokens, vaga) sai inteiro com a confirmação da **1ª
  parcela**, e parcela seguinte não paga não reverte nada — o cartão parcelado
  do Asaas é autorizado pelo total, e quem cobra o resto é o provedor.
- Visibilidade: **todos** os clientes ou **um cliente** (organização escolhida).
- Efeito ao pagar:
  - `tokens` — quantidade de tokens; credita `cobranca_tokens_extras` com origem
    `servico` (acumula, como o crédito manual).
  - `usuario_adicional` — +1 assento por contratação ativa.
  - `outro` — só registra a contratação e abre aviso na Central do dono
    (entrega manual: implantação, consultoria, treinamento...).

O revendedor vê também a lista de contratações (cliente, serviço, situação,
próximo vencimento) e pode cancelar uma contratação mensal.

## O que o cliente faz (menu "Serviços" no CRM, admin da org)
Vê os serviços visíveis para ele (todos + os direcionados à org dele), clica em
"Contratar", recebe o link de pagamento (mesmo fluxo de documento do pagador do
checkout). Vê "Meus serviços" com situação. Pode cancelar um mensal (vale até o
fim do mês pago).

## Pagamento — abordagem C (escolhida)
O CRM gera **cobrança avulsa** pelo adaptador do provedor (mesmo caminho de
`iniciarAjusteProporcional` / `lerPagamentoProporcional`, generalizado para
"pagamento avulso" com descrição e parcelas). Nenhuma assinatura nova no
provedor — a régua atual trata >1 assinatura viva como cobrança dupla, e a
mensalidade do plano não é tocada.
- Única: 1 cobrança. Pago → efeito aplicado uma vez (idempotente por
  contratação).
- Mensal: o cron diário gera a cobrança do próximo mês ~3 dias antes do
  vencimento. **Tolerância de 7 dias**: não pago 7 dias após o vencimento →
  contratação `suspensa` (vaga sai / serviço some de "ativos"); pagar depois
  reativa. Cancelada → não gera mais cobranças.
- Confirmação: webhook só acorda a releitura; o estado vem de
  `lerPagamentoProporcional` (pendente/pago/encerrado), como no ajuste.

Abordagens descartadas: (A) assinatura separada por serviço — conflita com a
detecção de cobrança dupla; (B) somar ao valor da assinatura — prorata e regras
diferentes por provedor, risco alto.

## Assentos
O limite efetivo = `max_assentos` do plano + nº de contratações
`usuario_adicional` ativas (não suspensas/canceladas). A soma entra **no banco**
(função usada por `trg_trava_assentos_do_plano`), para tela e banco nunca
discordarem. A mensagem de limite atingido aponta para Serviços.

## Dados (migration 9141 + apêndice no baseline)
- `cobranca_servicos` (catálogo da instalação; sem `organization_id`, com
  `organizacao_alvo uuid null` → organizations). Só platform admin escreve.
- `cobranca_servicos_contratacoes` (tenant-aware: `organization_id`, servico_id,
  situação `aguardando_pagamento|ativa|suspensa|cancelada|concluida`,
  `proximo_vencimento`, `parcelas`, snapshot de preço/efeito).
- `cobranca_servicos_pagamentos` (contratação, `pagamento_ref`, provedor, valor,
  vencimento, situação, `efeito_aplicado_em`), único por `(provedor, pagamento_ref)`.
- RLS: org lê só as próprias contratações; escrita só por rota (service role
  filtrando org da sessão). Funções novas com revoke public/anon.

## Regras transversais
Audit em toda mutação; Zod em todo input; `requireSupportWrite` nas rotas
mutantes; platform-admin + MFA no painel; rate limit na rota de contratar;
Idempotency-Key no "Contratar"; porta no `NAV_CATALOG`; fragmento `.changes/`
(capacidade_nova); i18n (pt/en/es).

## Fora do escopo
Cupom/desconto; reembolso automático; troca de quantidade num mesmo pedido
(compra 1 por vez); Mercado Pago.

## Deixado ao construtor
Layout das telas seguindo as abas de Cobrança existentes; horário do cron
(reaproveitar o cron de cobrança diário se houver).
