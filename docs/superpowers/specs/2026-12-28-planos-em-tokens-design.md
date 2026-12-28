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

## Decisões do construtor (calls do Claude, revisáveis pelo usuário)
1. **"Chave da instalação"** = toda chamada cuja credencial resolvida NÃO é uma linha de
   `ai_provider_credentials` da organização (o `.env`/padrão da instalação, inclusive o fallback que
   cai nela). Credencial da organização (BYOK) nunca conta nem bloqueia.
2. **O que conta**: chamadas de chat/turno que passam por `runModelCall` (agente, roteador,
   follow-up, resumo, avaliação, agente do sistema, visão de imagem/PDF quando vai pelo modelo de
   chat). **Não contam**: embeddings da base de conhecimento e transcrição de áudio (outra unidade de
   cobrança, custo baixo). Se algum desses não passar por runModelCall, fica de fora e é documentado.
   Tokens = input + output + cache_write + cache_read.
3. **Histórico**: sem backfill. A contagem começa no deploy; o ciclo em andamento conta só o uso
   daí em diante.
4. **Ciclo**: período corrente da assinatura. Em teste grátis vale a cota cheia do plano. Troca de
   plano no meio do ciclo: vale a cota do plano NOVO na hora (sem pró-rata). Assinatura cancelada ou
   suspensa: a suspensão de conta que já existe barra o uso. Empresa sem plano ou plano com
   `tokens_ia_mes` nulo = ilimitado.
5. **Livro e débito**: `usado_no_ciclo` é calculado de `llm_calls` (agregado, não lançamento por
   chamada). Extras: `cobranca_tokens_extras` só com créditos (positivos e, para correção do admin,
   negativos). Extras disponíveis = soma dos créditos − consumo que excedeu a cota do plano em todos
   os ciclos já fechados e no atual (excedente acima da cota consome extras). Saldo de extras nunca
   fica negativo na tela (mostra 0); se o consumo do ciclo passar da cota sem extras, bloqueia.
6. **Bloqueio**: erro tipado `tokens_esgotados` tratado como falha de IA nos chamadores existentes:
   turno do agente → hand-off existente para humano (sem mensagem nova ao cliente final);
   roteador/classificador → cai no roteamento padrão sem IA (fallback já existente); follow-up,
   resumo, avaliação, agente do sistema → pulam a rodada e registram o motivo.
7. **Avisos**: aos 80% e 100%, um por (org, ciclo, limiar): item na Central e faixa no topo para
   admin e manager da organização, no idioma da organização.
8. **Crédito manual do admin** (aba Clientes): quantidade em tokens (aceita negativa para estorno),
   motivo obrigatório, auditado. Sem teto.
9. Migration 9138, sujeita à checagem de colisão (`pnpm checar:colisao-de-migration`).

## Limites conhecidos

- **Só conta e só barra o que passa por `runModelCall`.** Chamadas que gravam `llm_calls` por fora dele não marcam `chave_da_instalacao` e não passam pelo gate: `lib/ai/decisao/*` (o Jev e afins), `lib/agent-engine/edge/crm/send-voice.ts`, `app/api/v1/contacts/[id]/ai-summary/route.ts`, `app/api/v1/conversations/[id]/resumo/route.ts`, `app/api/v1/contacts/[id]/rascunho-por-audio/route.ts`, `app/api/v1/reports/atendimento-v2/chat/route.ts`, `app/actions/onboarding/montarQuadro.ts`, `lib/ai/runtime/agent.ts`, `workers/ai-response-worker.ts`, `workers/ai-sentiment-worker.ts` e `workers/media-derive-worker.ts` (visão passa pelo orçamento em dólar, mas a linha não marca a chave). Áudio (`lib/messaging/media/escada-de-transcricao.ts`) e embeddings ficam de fora por decisão.
- **Estouro de até ~30 s por processo.** O gate guarda o veredito por 30 s (`TTL_DO_SALDO_MS`); nesse intervalo, um processo que ainda vê saldo pode fazer chamadas depois de a cota zerar. O excedente fica no ciclo e sai dos extras, se houver.
- **Telas leem sem gravar.** Faixa do topo, barra da Cobrança e coluna do painel do dono usam `fn_saldo_de_tokens_leitura`; só o gate e a rodada diária gravam ciclos (`fn_saldo_de_tokens`).
