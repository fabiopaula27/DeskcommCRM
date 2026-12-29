# Menu Serviços Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O revendedor cadastra serviços (únicos ou mensais) no painel de Cobrança e o admin da organização os contrata pelo menu "Serviços", pagando por cobrança avulsa na Stripe ou no Asaas, com o efeito (tokens, assento, entrega manual) aplicado uma vez quando o pagamento é confirmado.

**Architecture:** Três tabelas novas (catálogo, contratações, pagamentos) na migration 9141 + apêndice do baseline. O adaptador de provedor ganha `iniciarPagamentoAvulso`/`lerPagamentoAvulso` (generalização de `iniciarAjusteProporcional`/`lerPagamentoProporcional`, que passam a delegar). Um módulo `lib/cobranca/servicos/` concentra contratar, reconciliar (releitura idempotente acordada pelo webhook `cobranca.sinal` e pela rodada diária) e o ciclo mensal (cobrança 3 dias antes, suspensão 7 dias depois). O limite de assentos soma as contratações `usuario_adicional` ativas dentro de `fn_limite_do_plano`, então tela e trigger leem o mesmo número.

**Tech Stack:** Next.js 16 Route Handlers, Supabase (Postgres + RLS), Zod, Vitest, adaptadores `lib/cobranca/provedores/{stripe,asaas}.ts`.

**Spec:** `docs/superpowers/specs/2026-12-29-menu-servicos-design.md`

## Global Constraints

- Migration: `supabase/migrations/20261229140000_9141_menu_servicos.sql`, com `-- manifest:` no cabeçalho; o mesmo DDL vai, idempotente, ao apêndice de `supabase/baseline.sql` sob `-- ---- menu de serviços (migration 9141) ----`. Nada no `MANIFEST.md`.
- Toda função nova em `public`: `revoke execute ... from public, anon;` + grant só a quem precisa. Ao redefinir uma função existente, partir da **última** definição no baseline (`rfind`), nunca da primeira.
- Preço em centavos BRL (`preco_cents integer > 0`, `currency` fixo `'BRL'`).
- Cobrança: `unica` (com `parcelas_max` 1..12; 1 = à vista; parcelas só no Asaas cartão; Stripe sempre à vista) ou `mensal`.
- Visibilidade: `organizacao_alvo uuid null` → `organizations(id)`; null = todos.
- Efeitos: `tokens` (credita `cobranca_tokens_extras` com `origem = 'servico'`), `usuario_adicional` (+1 assento por contratação ativa), `outro` (só registra + aviso).
- Situações da contratação, verbatim: `aguardando_pagamento|ativa|suspensa|cancelada|concluida`.
- Mensal: cobrança do próximo mês gerada 3 dias antes do vencimento; não paga 7 dias após o vencimento → `suspensa`; pagar depois reativa; cancelada não gera cobrança.
- Estado do pagamento vem **só** da releitura no provedor (`pendente|pago|encerrado`); o webhook só acorda.
- Nenhuma assinatura nova no provedor; a mensalidade do plano não é tocada.
- Rotas mutantes: Zod, `requireSupportWrite()` antes do efeito, `audit()` no sucesso. Painel: `requirePlatformAdminEscrita()` (já exige MFA conforme política). "Contratar": rate limit + `Idempotency-Key` via `comIdempotencia` de `lib/api/idempotency.ts`.
- Respostas `ok()`/`fail()` de `lib/api/wrappers.ts`, snake_case.
- i18n pt/en/es para todo texto novo em `lib/i18n/dicionario.ts`.
- Fora do escopo: cupom, reembolso automático, quantidade >1 por pedido, Mercado Pago.

## Review Focus

1. **Webhook e rodada reconciliando o mesmo pagamento ao mesmo tempo** — o efeito (crédito de tokens) não pode ser aplicado duas vezes; espera-se um único lançamento em `cobranca_tokens_extras`. Teste na Task 4 (`aplica o efeito uma vez com duas reconciliações concorrentes`), garantido por `update ... set efeito_aplicado_em = now() where efeito_aplicado_em is null returning` como guarda.
2. **Serviço arquivado ou com preço alterado depois da contratação** — a contratação mensal segue cobrando o snapshot (`preco_cents_snapshot`), não o preço novo; serviço arquivado some do catálogo do cliente mas não cancela contratações. Teste na Task 5 (`mensal cobra o snapshot mesmo com o serviço arquivado e o preço mudado`).
3. **Serviço direcionado a outra organização** — o cliente não vê nem contrata (`404 not_found`, nunca 403 que revela existência). Teste na Task 4 (`recusa contratar serviço direcionado a outra org`) e na Task 1 (invariante RLS).
4. **Remover membro com assento adicional suspenso** — a suspensão não expulsa ninguém; só barra a próxima entrada (trigger). A tela mostra uso acima do limite sem erro. Teste na Task 6 (`suspensa não derruba membros existentes, só barra o próximo`).
5. **Provedor não configurado / Stripe com `parcelas > 1`** — contratar responde `409 cobranca_nao_configurada`; parcelas na Stripe são forçadas a 1 antes de chamar o provedor, sem erro ao cliente. Testes nas Tasks 2 e 4.

---

## File Structure

- `supabase/migrations/20261229140000_9141_menu_servicos.sql` — DDL, RLS, `fn_limite_do_plano` redefinida.
- `supabase/baseline.sql` — apêndice com o mesmo DDL.
- `lib/cobranca/provedores/{contrato,stripe,asaas,base-de-teste}.ts` — pagamento avulso.
- `lib/cobranca/servicos/vocabulario.ts` — enums, schemas Zod, tipos de linha.
- `lib/cobranca/servicos/catalogo.ts` — CRUD do catálogo (painel) e leitura visível (cliente).
- `lib/cobranca/servicos/contratar.ts` — criar contratação + primeira cobrança.
- `lib/cobranca/servicos/reconciliar.ts` — releitura + aplicação idempotente do efeito.
- `lib/cobranca/servicos/ciclo.ts` — rodada mensal (gerar, suspender, encerrar canceladas).
- `app/api/v1/admin/cobranca/servicos/route.ts`, `[id]/route.ts`, `contratacoes/route.ts`, `contratacoes/[id]/cancelar/route.ts`.
- `app/api/v1/cobranca/servicos/route.ts` (GET catálogo + minhas), `[id]/contratar/route.ts`, `contratacoes/[id]/cancelar/route.ts`, `contratacoes/[id]/sincronizar/route.ts`.
- `app/admin/(protected)/cobranca/_servicos.tsx` + `_abas-lista.ts` (aba `servicos`).
- `app/app/settings/servicos/page.tsx` + `_cliente.tsx`.
- `lib/navigation/catalogo.ts`, `lib/cobranca/limites.ts`, `lib/cobranca/rodada.ts`, `lib/cobranca/sincronizar.ts`, `lib/i18n/dicionario.ts`, `.changes/9141-menu-servicos.md`.

---

### Task 1: Schema, RLS e assentos no banco

**Files:**
- Create: `supabase/migrations/20261229140000_9141_menu_servicos.sql`
- Modify: `supabase/baseline.sql` (apêndice no fim)
- Test: `tests/invariants/cobranca-servicos.test.ts` (escrito, não executável localmente — sem Postgres), `tests/unit/manifest-x-migrations.test.ts` (já existe; só rodar)

**Interfaces:**
- Produces (tabelas):
  - `cobranca_servicos(id uuid pk, nome text not null, descricao text, preco_cents integer not null check (>0), currency text not null default 'BRL' check (='BRL'), cobranca text check in ('unica','mensal'), parcelas_max smallint not null default 1 check (1..12), efeito text check in ('tokens','usuario_adicional','outro'), tokens_quantidade bigint null, organizacao_alvo uuid null references organizations on delete cascade, arquivado_em timestamptz null, criado_por uuid, created_at, updated_at)`; check `(efeito='tokens') = (tokens_quantidade is not null and tokens_quantidade > 0)`; check `cobranca='unica' or parcelas_max=1`.
  - `cobranca_servicos_contratacoes(id uuid pk, organization_id uuid not null references organizations on delete cascade, servico_id uuid not null references cobranca_servicos on delete restrict, situacao text check in ('aguardando_pagamento','ativa','suspensa','cancelada','concluida'), cobranca text, efeito text, nome_snapshot text, preco_cents_snapshot integer, tokens_snapshot bigint null, parcelas smallint not null default 1, proximo_vencimento date null, cancelar_no_fim boolean not null default false, entregue_em timestamptz null, criado_por uuid, created_at, updated_at)`; index `(organization_id, situacao)`.
  - `cobranca_servicos_pagamentos(id uuid pk, organization_id uuid not null ..., contratacao_id uuid not null references cobranca_servicos_contratacoes on delete cascade, provedor text not null, pagamento_ref text not null, url text, valor_cents integer not null, vencimento date not null, situacao text check in ('pendente','pago','encerrado'), efeito_aplicado_em timestamptz null, created_at, updated_at)`; `unique (provedor, pagamento_ref)`; `unique (contratacao_id, vencimento)` (um pagamento por ciclo).
  - `fn_assentos_adicionais(p_org uuid) returns integer` — `count(*)` de contratações `efeito='usuario_adicional' and situacao='ativa'`; `security definer`, `search_path=''`, revoke public/anon, grant authenticated, service_role.
  - `fn_limite_do_plano(p_org, p_recurso)` redefinida a partir da última definição do baseline (linha ~48027): para `'assentos'`, quando o limite do plano não é null, retorna `limite + fn_assentos_adicionais(p_org)`. Grants reaplicados idênticos aos da última definição.
- RLS: `cobranca_servicos` — select para `authenticated` onde `arquivado_em is null and (organizacao_alvo is null or organizacao_alvo in (select fn_user_org_ids()))`; sem policy de escrita. Contratações e pagamentos — `tenant_isolation_<tabela>_select` (`organization_id in fn_user_org_ids()`), sem policy de escrita (escrita só service role).

- [ ] **Step 1: Write the failing invariant test** `tests/invariants/cobranca-servicos.test.ts`, usando `tests/invariants/cobranca-helpers.ts`:
  - `org B não lê contratação nem pagamento da org A` — select como usuário de B retorna 0 linhas.
  - `serviço direcionado a A é invisível para B` — select em `cobranca_servicos` como B não traz a linha.
  - `authenticated não insere contratação` — insert como usuário de A falha (RLS).
  - `limite de assentos soma usuario_adicional ativo` — plano `max_assentos=2`, 1 contratação ativa → `fn_limite_do_plano(org,'assentos') = 3`; mudar para `suspensa` → `2`; plano sem limite → `null`.
  - `trigger barra o 4º membro com limite 3` — erro `PT402` com `limite_do_plano:assentos:3`.
  - `anon não executa fn_assentos_adicionais`.
- [ ] **Step 2: Write migration + apêndice idempotente** (`create table if not exists`, `drop policy if exists` + `create policy`, `create or replace function`, `add constraint` após `drop constraint if exists`). Cabeçalho: `-- manifest: menu Serviços — catálogo, contratações e pagamentos avulsos do revendedor; assentos somam usuario_adicional ativo em fn_limite_do_plano`.
- [ ] **Step 3: Run** `pnpm vitest run tests/unit/manifest-x-migrations.test.ts tests/unit/baseline-no-piso-do-postgres.test.ts` → PASS. `pnpm test:db` não roda aqui (sem Postgres); registrar como pendente de CI.
- [ ] **Step 4: Regenerar tipos** à mão em `lib/database.types.ts` (três tabelas + `fn_assentos_adicionais`) e rodar `pnpm exec tsc --noEmit -p tsconfig.json` → 0 erros.
- [ ] **Step 5: Commit** `feat(cobranca): schema do menu Serviços (9141)`.

### Task 2: Pagamento avulso no adaptador (parcelas no Asaas)

**Files:**
- Modify: `lib/cobranca/provedores/contrato.ts`, `stripe.ts`, `asaas.ts`, `base-de-teste.ts`
- Test: `lib/cobranca/provedores/stripe.test.ts`, `asaas.test.ts`, `contrato.test.ts`

**Interfaces:**
- Produces, em `AdaptadorDeCobranca`:
  ```ts
  iniciarPagamentoAvulso(p: { clienteRef: string; orgId: string; descricao: string; valorCents: number;
    parcelas: number; vencimento: string /* YYYY-MM-DD */; chaveIdempotencia: string; urlDeVolta: string;
    metadados: Record<string, string> }): Promise<{ pagamentoRef: string; url: string }>;
  lerPagamentoAvulso(pagamentoRef: string): Promise<"pendente" | "pago" | "encerrado">;
  ```
- `iniciarAjusteProporcional` passa a chamar `iniciarPagamentoAvulso` com `parcelas: 1`, descrição atual e `metadados` atuais; `lerPagamentoProporcional` vira alias de `lerPagamentoAvulso`. Comportamento externo do ajuste inalterado.
- Stripe: Checkout Session `mode: "payment"`, ignora `parcelas` (sempre 1), `metadata` = `metadados`; `vencimento` não se aplica (sessão expira no padrão atual).
- Asaas: `parcelas === 1` → `billingType: "UNDEFINED"`, `dueDate: vencimento`; `parcelas > 1` → `billingType: "CREDIT_CARD"`, `installmentCount: parcelas`, `installmentValue: valorCents/parcelas/100` arredondado com a última parcela absorvendo o resto via `totalValue`; `externalReference` = `chaveIdempotencia`; a busca de existente por `externalReference` (padrão já usado na linha ~521) mantém a idempotência. Parcelado: "pago" = primeira parcela `RECEIVED|CONFIRMED` (decisão: o efeito é entregue na 1ª parcela).

- [ ] **Step 1: Failing tests:**
  - `stripe: iniciarPagamentoAvulso cria sessão payment com metadata e ignora parcelas` — fetch mockado recebe `mode=payment`, `metadata[contratacao_id]=…`, nenhum campo de parcelas.
  - `asaas: à vista usa UNDEFINED e dueDate do vencimento`.
  - `asaas: 3 parcelas usa CREDIT_CARD com installmentCount 3 e totalValue exato` — `valorCents=10000` → `totalValue: 100`, `installmentCount: 3`.
  - `asaas: reusa cobrança existente com o mesmo externalReference` — 2ª chamada não faz POST.
  - `ajuste proporcional continua igual` — os testes existentes de `iniciarAjusteProporcional` seguem verdes sem alteração.
  - `contrato: base-de-teste implementa pagamento avulso` (o teste de contrato que percorre métodos).
- [ ] **Step 2: Run** `pnpm vitest run lib/cobranca/provedores` → FAIL (método inexistente).
- [ ] **Step 3: Implementar** nos quatro arquivos.
- [ ] **Step 4: Run** `pnpm vitest run lib/cobranca/provedores lib/cobranca/troca.test.ts lib/cobranca/sincronizar.test.ts` → PASS; `pnpm exec tsc --noEmit -p tsconfig.json` → 0.
- [ ] **Step 5: Commit** `feat(cobranca): pagamento avulso no adaptador, com parcelas no Asaas`.

### Task 3: Catálogo no painel (API + aba Serviços)

**Files:**
- Create: `lib/cobranca/servicos/vocabulario.ts`, `lib/cobranca/servicos/catalogo.ts`, `app/api/v1/admin/cobranca/servicos/route.ts`, `app/api/v1/admin/cobranca/servicos/[id]/route.ts`, `app/api/v1/admin/cobranca/servicos/contratacoes/route.ts`, `app/admin/(protected)/cobranca/_servicos.tsx`
- Modify: `app/admin/(protected)/cobranca/_abas-lista.ts` (acrescentar `"servicos"` antes de `"clientes"`), `_abas.tsx`, `page.tsx`, `lib/i18n/dicionario.ts`
- Test: `lib/cobranca/servicos/vocabulario.test.ts`, `app/api/v1/admin/cobranca/servicos/route.test.ts`

**Interfaces:**
- Produces (`vocabulario.ts`): `SITUACOES_DA_CONTRATACAO`, `EFEITOS_DE_SERVICO`, `COBRANCAS_DE_SERVICO` (const arrays); `type Servico`, `type Contratacao`, `type PagamentoDeServico`; `esquemaDoServico: z.ZodType<EntradaDoServico>` com refinamentos (tokens exige `tokens_quantidade`; mensal força `parcelas_max=1`; `preco_cents` inteiro 1..100_000_000).
- Produces (`catalogo.ts`):
  - `listarServicosDoPainel(admin: SupabaseClient, opts: { incluirArquivados: boolean }): Promise<Servico[]>`
  - `criarServico(admin, entrada: EntradaDoServico, ator: string): Promise<Servico>`
  - `editarServico(admin, id: string, entrada: Partial<EntradaDoServico>): Promise<Servico | null>` — `efeito` e `cobranca` imutáveis depois da 1ª contratação (retorna erro `servico_com_contratacoes`).
  - `arquivarServico(admin, id): Promise<boolean>` (soft: `arquivado_em = now()`)
  - `listarServicosVisiveis(admin, orgId: string): Promise<Servico[]>` — `arquivado_em is null and (organizacao_alvo is null or = orgId)`.
  - `listarContratacoesDoPainel(admin, filtro: { situacao?: string; cursor?: string }): Promise<{ itens: (Contratacao & { organizacao_nome: string })[]; cursor: string | null }>`
- Rotas: `GET/POST /api/v1/admin/cobranca/servicos`, `PATCH/DELETE .../[id]` (DELETE = arquivar), `GET .../contratacoes`. Padrão idêntico a `admin/cobranca/planos/route.ts`: `requireSupportWrite()` → `requirePlatformAdminEscrita()` → Zod → efeito → `audit({ action: "cobranca.servico_criado" | "cobranca.servico_editado" | "cobranca.servico_arquivado" })`.
- UI: aba "Serviços" com formulário (nome, descrição, preço em R$ convertido a centavos, cobrança, parcelas só quando única, visibilidade com seletor de organização, efeito + quantidade de tokens) e duas listas: serviços e contratações (cliente, serviço, situação, próximo vencimento, ação "Cancelar" só em mensal ativa/suspensa — Task 4 entrega a rota; "Marcar entregue" para `outro` pago com `entregue_em` null).

- [ ] **Step 1: Failing tests:**
  - `esquema recusa tokens sem quantidade` / `força parcelas_max 1 em mensal` / `recusa preço não inteiro`.
  - `POST sem platform admin responde 403` / `POST em suporte somente-leitura é barrado por requireSupportWrite` / `POST válido cria e audita cobranca.servico_criado`.
  - `PATCH muda efeito de serviço com contratações → 409 servico_com_contratacoes`.
  - `DELETE arquiva e o serviço some de listarServicosVisiveis`.
- [ ] **Step 2: Run** `pnpm vitest run lib/cobranca/servicos app/api/v1/admin/cobranca/servicos` → FAIL.
- [ ] **Step 3: Implementar** módulo, rotas, aba e chaves i18n (pt/en/es).
- [ ] **Step 4: Run** os mesmos + `pnpm vitest run tests/unit/i18n*` → PASS; tsc → 0.
- [ ] **Step 5: Commit** `feat(cobranca): catálogo de serviços no painel`.

### Task 4: Contratar, reconciliar e aplicar efeito uma vez

**Files:**
- Create: `lib/cobranca/servicos/contratar.ts`, `lib/cobranca/servicos/reconciliar.ts`, `app/api/v1/cobranca/servicos/route.ts`, `app/api/v1/cobranca/servicos/[id]/contratar/route.ts`, `app/api/v1/cobranca/servicos/contratacoes/[id]/sincronizar/route.ts`, `app/api/v1/cobranca/servicos/contratacoes/[id]/cancelar/route.ts`, `app/api/v1/admin/cobranca/servicos/contratacoes/[id]/cancelar/route.ts`, `app/api/v1/admin/cobranca/servicos/contratacoes/[id]/entregue/route.ts`
- Modify: `lib/cobranca/sincronizar.ts` (o consumidor de `cobranca.sinal` também chama `reconciliarPagamentosDaOrg`)
- Test: `lib/cobranca/servicos/contratar.test.ts`, `lib/cobranca/servicos/reconciliar.test.ts`, `app/api/v1/cobranca/servicos/[id]/contratar/route.test.ts`

**Interfaces:**
- Consumes: `iniciarPagamentoAvulso`/`lerPagamentoAvulso` (Task 2); `listarServicosVisiveis` (Task 3); `documentoDoPagador`/`exigeDocumento` (`lib/cobranca/documento.ts`) e `garantirCliente` do adaptador, como em `lib/cobranca/checkout.ts`.
- Produces:
  - `contratarServico(admin, p: { orgId: string; servicoId: string; parcelas: number; documento: string | null; ator: string; urlDeVolta: string; chaveIdempotencia: string }): Promise<{ ok: true; contratacaoId: string; url: string } | { ok: false; codigo: "not_found" | "cobranca_nao_configurada" | "documento_obrigatorio" | "ja_contratado" | "parcelas_invalidas" }>` — `ja_contratado` só para mensal com contratação `ativa|suspensa|aguardando_pagamento` do mesmo serviço; parcelas > `parcelas_max` → `parcelas_invalidas`; Stripe força 1. Cria contratação `aguardando_pagamento` com snapshots, pagamento com `vencimento = hoje (America/Sao_Paulo)`, `metadados { contratacao_id, organization_id, tipo: "servico" }`.
  - `reconciliarPagamento(admin, pagamentoId: string, deps?: { adaptadorDe?: typeof adaptadorDe; agora?: () => Date }): Promise<"pendente" | "pago" | "encerrado">` — lê o provedor, grava `situacao`; se `pago`: guarda atômica `efeito_aplicado_em is null` → aplica efeito → contratação: única → `concluida` (tokens/outro) ou `ativa` (usuario_adicional único = assento permanente — ver ambiguidades), mensal → `ativa` e `proximo_vencimento = vencimento + 1 mês`; `encerrado` numa 1ª cobrança → contratação `cancelada`.
  - `aplicarEfeito(admin, contratacao: Contratacao): Promise<void>` — `tokens`: insert em `cobranca_tokens_extras { origem: 'servico', quantidade: tokens_snapshot, motivo: 'servico:<contratacao_id>' }` só no 1º pagamento de cada ciclo; `usuario_adicional`: nada além da situação; `outro`: aviso em `agent_inbox_items` (`kind 'cobranca'`, `ref_kind 'servico_contratado'`, `ref_id` = contratação) na org contratante, e linha "a entregar" no painel.
  - `reconciliarPagamentosDaOrg(admin, orgId): Promise<number>` — todos os pagamentos `pendente` da org.
  - `cancelarContratacao(admin, p: { contratacaoId: string; orgId: string | null; ator: string }): Promise<"ok" | "not_found" | "nao_cancelavel">` — mensal: `cancelar_no_fim = true` (vale até `proximo_vencimento`); `aguardando_pagamento`: `cancelada` já. `orgId=null` = painel.
- Rotas cliente: `minRole admin` da org via sessão (`getUser`), org da sessão, nunca do body. `POST contratar`: rate limit (Upstash, 10/min por org), `comIdempotencia` com `Idempotency-Key` UUID obrigatório, Zod `{ parcelas: int 1..12, documento?: string }`, `requireSupportWrite()`, audit `cobranca.servico_contratado`. Cancelar: audit `cobranca.servico_cancelado`. Sincronizar: releitura sob demanda ao voltar do provedor (sem audit se nada mudou).

- [ ] **Step 1: Failing tests:**
  - `recusa contratar serviço direcionado a outra org` → `not_found`.
  - `sem provedor configurado → cobranca_nao_configurada`.
  - `stripe força parcelas 1` — adaptador recebe `parcelas: 1` com pedido de 3.
  - `mensal já ativo → ja_contratado`; `única pode ser contratada de novo`.
  - `pago aplica tokens uma vez` — duas chamadas seguidas → 1 insert.
  - `aplica o efeito uma vez com duas reconciliações concorrentes` — `Promise.all` de duas → 1 insert (a guarda `update ... where efeito_aplicado_em is null` retorna 0 linhas na 2ª).
  - `outro pago abre aviso com ref_kind servico_contratado`.
  - `mensal pago fica ativa com proximo_vencimento + 1 mês` (31/01 → 28/02).
  - `rota: sem Idempotency-Key → 400; repetida devolve a mesma url sem 2º pagamento`.
  - `rota: membro agent → 403`.
- [ ] **Step 2: Run** `pnpm vitest run lib/cobranca/servicos app/api/v1/cobranca/servicos` → FAIL.
- [ ] **Step 3: Implementar**; no `sincronizar.ts`, depois da releitura da assinatura, `await reconciliarPagamentosDaOrg(admin, orgId)` dentro de try/log (falha ali não derruba a sincronização do plano).
- [ ] **Step 4: Run** os mesmos + `pnpm vitest run lib/cobranca/sinal.handler.test.ts lib/cobranca/sincronizar.test.ts tests/unit/suporte-cobertura-de-efeitos.test.ts` → PASS; tsc → 0.
- [ ] **Step 5: Commit** `feat(cobranca): contratar serviço e aplicar o efeito uma vez`.

### Task 5: Ciclo mensal na rodada diária

**Files:**
- Create: `lib/cobranca/servicos/ciclo.ts`
- Modify: `lib/cobranca/rodada.ts` (`ResumoDaRodada` ganha `servicos: ResumoDoCiclo`), `app/api/v1/cron/cobranca/route.ts` (só se o audit condicional precisar do novo contador)
- Test: `lib/cobranca/servicos/ciclo.test.ts`, `lib/cobranca/rodada.test.ts`

**Interfaces:**
- Consumes: `iniciarPagamentoAvulso` (Task 2), `reconciliarPagamento` (Task 4).
- Produces: `rodarCicloDeServicos(admin, deps?: { agora?: () => Date; adaptadorDe?: typeof adaptadorDe }): Promise<ResumoDoCiclo>` com `interface ResumoDoCiclo { cobrancasGeradas: number; suspensas: number; reativadas: number; encerradas: number; falhas: number }`. Constantes exportadas `DIAS_DE_ANTECEDENCIA = 3`, `DIAS_DE_TOLERANCIA = 7`.
- Regras, em ordem, por contratação mensal:
  1. `cancelar_no_fim` e `hoje >= proximo_vencimento` → `cancelada` (nenhuma cobrança nova).
  2. `situacao in ('ativa','suspensa')` e `hoje >= proximo_vencimento - 3 dias` e não existe pagamento com `vencimento = proximo_vencimento` → gerar com `valorCents = preco_cents_snapshot`, `chaveIdempotencia = "servico:<id>:<vencimento>"` (o `unique (contratacao_id, vencimento)` é a 2ª guarda).
  3. Reconciliar pagamentos `pendente` de contratações mensais.
  4. Pagamento `pendente` com `hoje > vencimento + 7 dias` → contratação `suspensa`, aviso na Central (`ref_kind 'servico_suspenso'`).
  5. Pagamento pago de contratação `suspensa` → `ativa` (feito em `reconciliarPagamento`; aqui só contado em `reativadas`).
- A rodada já audita só quando houve efeito; somar `cobrancasGeradas + suspensas + encerradas` ao critério.

- [ ] **Step 1: Failing tests:**
  - `gera a cobrança 3 dias antes e não 4` — vencimento 10/02: em 06/02 nada; em 07/02 1 chamada.
  - `não gera duas vezes no mesmo ciclo` — duas rodadas no mesmo dia → 1 chamada.
  - `suspende no 8º dia, não no 7º` — vencimento 10/02 pendente: 17/02 ativa; 18/02 suspensa.
  - `pagar depois da suspensão reativa`.
  - `cancelar_no_fim encerra no vencimento sem gerar cobrança`.
  - `mensal cobra o snapshot mesmo com o serviço arquivado e o preço mudado`.
  - `falha do provedor numa contratação não interrompe as outras` — `falhas: 1`, demais processadas.
  - `rodada.test: resumo inclui servicos e audita só com efeito`.
- [ ] **Step 2: Run** `pnpm vitest run lib/cobranca/servicos/ciclo.test.ts lib/cobranca/rodada.test.ts` → FAIL.
- [ ] **Step 3: Implementar**; datas civis em `America/Sao_Paulo` com o helper de `lib/cobranca/fuso.ts`.
- [ ] **Step 4: Run** os mesmos + `pnpm vitest run app/api/v1/cron/cobranca tests/unit/cron-audita-so-quando-ha-efeito.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(cobranca): ciclo mensal dos serviços na rodada diária`.

### Task 6: Assentos na tela e mensagem de limite

**Files:**
- Modify: `lib/cobranca/limites.ts`, `lib/i18n/dicionario.ts`
- Test: `lib/cobranca/limites.test.ts`, `tests/invariants/cobranca-assentos.test.ts` (acrescentar caso; não executável aqui)

**Interfaces:**
- Consumes: `fn_limite_do_plano` redefinida (Task 1) — `lerLimiteDoPlano` já a consulta, então o número da tela muda sem código novo; confirmar lendo o arquivo e, se ele calcular o limite em TS a partir do plano, trocar para a RPC.
- Produces: `mensagemDoLimite("assentos", limite, idioma)` passa a terminar com a frase pt `"Contrate usuários adicionais em Configurações › Serviços."` (en/es no dicionário); `traduzirLimiteDoPlano` ganha `acao: { href: "/app/settings/servicos" }` quando `recurso === "assentos"`. Canais inalterados.

- [ ] **Step 1: Failing tests:**
  - `mensagem de assentos aponta para Serviços` (pt/en/es).
  - `mensagem de canais não muda`.
  - Invariante: `suspensa não derruba membros existentes, só barra o próximo` — 3 membros com limite 3 (2 + 1 adicional), suspender → os 3 seguem com `revoked_at null`; inserir o 4º → `PT402` com limite 2.
- [ ] **Step 2: Run** `pnpm vitest run lib/cobranca/limites.test.ts` → FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Run** → PASS; tsc → 0.
- [ ] **Step 5: Commit** `feat(cobranca): limite de assentos aponta para Serviços`.

### Task 7: Menu Serviços do cliente, porta, fragmento

**Files:**
- Create: `app/app/settings/servicos/page.tsx`, `app/app/settings/servicos/_cliente.tsx`, `.changes/9141-menu-servicos.md`, `tests/e2e/servicos-contratar.spec.ts`
- Modify: `lib/navigation/catalogo.ts`, `lib/i18n/dicionario.ts`, `docs/testing/user-journey-map.md`, `docs/architecture/` (mapa de cobrança: peça nova com arestas para `cobranca.sinal`, rodada, `cobranca_tokens_extras`, trigger de assentos)
- Test: `tests/unit/navegacao-completude.test.ts` (existente), `app/app/settings/servicos/_cliente.test.tsx`

**Interfaces:**
- Consumes: `GET /api/v1/cobranca/servicos` → `{ data: { servicos: Servico[]; contratacoes: Contratacao[] } }`; `POST .../[id]/contratar`; `POST .../contratacoes/[id]/cancelar`; `POST .../contratacoes/[id]/sincronizar` (Task 4).
- Produces: entrada no `NAV_CATALOG` logo após "Plano e cobrança": `{ href: "/app/settings/servicos", label: "Serviços", description: "Contrate tokens, usuários adicionais e serviços do seu fornecedor.", icon: "ShoppingBag", group: "organizacao", section: "Sua empresa", minRole: "admin" }`.
- Tela: cards do catálogo (nome, descrição, preço formatado, "à vista" / "em até Nx no cartão" / "por mês"); "Contratar" abre o mesmo campo de documento do checkout quando `exigeDocumento`, gera UUID de `Idempotency-Key` por clique, redireciona para a `url`. Ao voltar (`?servico=<id>`), chama sincronizar. Seção "Meus serviços" com situação traduzida, próximo vencimento e "Cancelar" em mensal (texto: "Continua ativo até {data}."). Quando o provedor não está configurado, o catálogo aparece com o botão desabilitado e a explicação.
- Fragmento: `impacto: capacidade_nova`, `secao: adicionado`, título "Menu Serviços: o cliente contrata tokens, usuários adicionais e serviços do revendedor pelo CRM"; corpo cita a migration 9141 e que nada muda para quem não cadastrar serviço.

- [ ] **Step 1: Failing tests:**
  - `_cliente: botão Contratar envia Idempotency-Key e redireciona para a url`.
  - `_cliente: mensal cancelado mostra "Continua ativo até"`.
  - `navegacao-completude` passa com a porta nova (falha antes se a página existir sem porta).
- [ ] **Step 2: Run** `pnpm vitest run app/app/settings/servicos tests/unit/navegacao-completude.test.ts` → FAIL.
- [ ] **Step 3: Implementar** página, porta, i18n, fragmento, mapa de jornadas (`[P1]` J-serviços) e spec e2e (painel cria serviço de tokens → cliente contrata → provedor de teste `base-de-teste` marca pago → saldo de tokens sobe).
- [ ] **Step 4: Run** `pnpm test:unit > vt.log 2>&1; echo exit=$?` → exit 0, rodapé sem falhas; `pnpm exec tsc --noEmit -p tsconfig.json` → 0; `pnpm lint` → 0; `pnpm release:conferir` → OK. E2E e `test:db` ficam para o CI (sem Postgres local); prova visual pela tela é pendência declarada.
- [ ] **Step 5: Commit** `feat(cobranca): menu Serviços do cliente`.

---

## Decisões tomadas onde a spec é ambígua

- **Parcelado:** o efeito é aplicado quando a 1ª parcela é confirmada; as demais seguem no Asaas sem acompanhamento do CRM.
- **`usuario_adicional` com cobrança única:** vira assento permanente (contratação fica `ativa`, nunca `concluida`). `tokens`/`outro` únicos vão para `concluida`.
- **Cancelamento pelo revendedor:** mesma semântica do cliente (vale até o fim do mês pago); contratação ainda `aguardando_pagamento` cancela na hora.
- **"Aviso na Central do dono" (`outro`):** aviso na Central da organização contratante + linha "a entregar" com ação "Marcar entregue" no painel (o revendedor não tem Central própria garantida).
- **Primeira cobrança mensal:** vence no dia da contratação; o ciclo conta a partir do pagamento confirmado (`proximo_vencimento = vencimento + 1 mês`).
- **Tokens mensais:** creditados a cada ciclo pago.
