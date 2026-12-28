# Planos em tokens de IA (parte 1 de 3 — cobrança do revendedor)

## Contexto e porquê
O dono da instalação (SOLUTCRM) vende planos Bronze/Prata/Ouro: N usuários + X milhões de tokens de
IA por mês (slide comercial). Hoje o plano (`cobranca_planos`) tem teto de IA em US$
(`teto_ia_usd_cents`) que só AVISA (rotina diária `avisarTetoDeIa`, lib/cobranca/rodada.ts) e nunca
bloqueia. O cliente precisa receber exatamente o que o slide promete, e o revendedor não pode pagar
IA ilimitada.

Programa completo (decidido com o usuário, nesta ordem):
1. **Esta spec** — planos em tokens com bloqueio real.
2. Opção "padrão da organização" no campo "Empresa de inteligência artificial" do agente: usa a chave
   da instalação e consome os tokens do plano.
3. Menu **Serviços**: serviços criados no painel admin (visíveis a todos ou a um cliente específico,
   forma de pagamento configurável), entre eles implantação, pacotes de tokens e **usuário adicional**
   (cada um comprado soma 1 vaga ao plano; o plano NÃO ganha campo de preço de usuário extra).

## Decisões do usuário
- Limite em **tokens**, não em US$.
- Usuário adicional vendido pelo menu Serviços (parte 3).
- Tokens de pacote extra **acumulam** (não vencem); tokens do plano não passam para o mês seguinte.

## Escopo desta parte
### Painel admin › Cobrança › Planos
- Campo novo "Tokens de IA por mês" (entrada em milhões, aceita decimal, ex.: 3 ou 2,5; gravado em
  tokens inteiros, coluna `tokens_ia_mes bigint null`, null = sem limite).
- "Teto de uso de IA (US$)" sai do formulário. Planos com teto US$ e sem tokens continuam com o
  aviso diário de hoje (não quebrar). Editar e salvar um plano com tokens limpa a semântica antiga?
  NÃO: a coluna US$ fica intocada; só some da tela. "Máximo de pessoas" passa a se chamar
  "Usuários incluídos" (mesma coluna `max_assentos`).
- Listagem do plano mostra "Usuários: 1 · Números: 1 · IA: 3 mi tokens/mês".

### O que conta
- Só chamadas de IA feitas com a **chave da instalação** (BYOK do cliente não consome).
  `llm_calls` não registra a origem da chave hoje → coluna nova `chave_da_instalacao boolean not null
  default false`, gravada por `runModelCall` (lib/agent-engine/edge/llm/run-model-call.ts) a partir
  da resolução de credencial (lib/ai/gateway-binding.ts já distingue "chave desta instalação").
- Tokens = input_tokens + output_tokens + cache_write_tokens (cache_read conta? decisão do builder,
  registrar; proposta: cache_read conta, é token processado).
- Todas as finalidades (agente, roteador/classificador, follow-up, resumo, avaliação, agente do
  sistema).

### Saldo
- Janela = ciclo atual da assinatura (início/fim do período em `cobranca_assinaturas`); sem
  assinatura ou empresa isenta (sem plano) = sem limite.
- Saldo = `tokens_ia_mes` − usado no ciclo + saldo de pacotes extras. Pacotes (parte 3) acumulam:
  o consumo gasta primeiro a cota do plano, depois os pacotes. Esta parte já cria a tabela-livro
  `cobranca_tokens_extras` (org, quantidade, origem, criado_em) e o débito dos pacotes, para a
  parte 3 só inserir créditos. Admin pode creditar tokens manualmente na aba Clientes (útil até a
  parte 3 existir) — auditado.
- Função no banco (`security definer`, revogada de anon/authenticated/public, só service_role)
  devolvendo {cota_plano, usado_no_ciclo, extras_disponiveis, restante, fim_do_ciclo} numa chamada.

### Bloqueio
- Antes de cada chamada com chave da instalação: se restante ≤ 0 → não chama o modelo, erro
  tipado `tokens_esgotados`. O turno do agente não responde; a conversa segue com a equipe humana
  (mesmo caminho de quando a IA falha/hand-off). Uma chamada em andamento pode ultrapassar um pouco
  o saldo (aceito; o excedente é debitado dos extras ou fica negativo e zera no próximo ciclo).
- Cache curto do saldo por org (ex.: 30 s) para não consultar o banco a cada chamada.
- Aviso na Central (agent_inbox_items) e faixa no topo do CRM aos 80% e aos 100%, um por ciclo,
  com botão "Comprar mais tokens" (até a parte 3, leva a "Plano e cobrança").
- Auditoria/log quando bloqueia (uma vez por ciclo, não por chamada).

### Tela do cliente › Plano e cobrança
- Barra: "1,2 mi de 3 mi tokens · renova em 12/01" + linha "Tokens extras: 500 mil".

## Fora desta parte
Opção "padrão da organização" no agente (parte 2), menu Serviços e venda de pacotes/usuário
adicional (parte 3), conversão de planos antigos de US$ para tokens.

## Restrições
Migration 9138 + apêndice idempotente no baseline + `-- manifest:`; tudo multi-tenant; Zod nos
inputs; audit em mutação; i18n pt-BR (+ en/es como o repo exige); fragmento em `.changes/`.
