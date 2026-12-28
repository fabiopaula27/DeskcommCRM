# Planos em tokens de IA — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plano do revendedor com cota mensal de tokens de IA que bloqueia de verdade, saldo de tokens extras acumulável, crédito manual pelo admin, e uso visível ao cliente.

**Architecture:** O banco guarda a cota (`cobranca_planos.tokens_ia_mes`), a origem de cada chamada (`llm_calls.chave_da_instalacao`) e os créditos extras (`cobranca_tokens_extras`); uma função `security definer` devolve o saldo numa chamada. `runModelCall` grava a origem e consulta o saldo (cache 30 s) antes de chamar o modelo com a chave da instalação, lançando `TokensEsgotadosError`. Telas: plano no painel admin, crédito na aba Clientes, barra em Plano e cobrança, avisos 80/100%.

**Tech Stack:** Next.js 16, React 19, TS, Zod, Vitest, Supabase/Postgres (pg Pool no edge LLM).

**Spec:** docs/superpowers/specs/2026-12-28-planos-em-tokens-design.md (inclui a seção "Decisões do construtor", que é vinculante)

## Global Constraints
- Migration `supabase/migrations/<timestamp>_9138_planos_em_tokens.sql` com `-- manifest:` no cabeçalho + apêndice idempotente no fim de `supabase/baseline.sql` (`-- ---- planos em tokens (migration 9138) ----`); conferir com `pnpm checar:colisao-de-migration`.
- Função nova em public: `revoke execute ... from public, anon;` e grant só a `service_role`.
- `cobranca_*` são da INSTALAÇÃO quando não têm organization_id; `cobranca_tokens_extras` TEM `organization_id uuid not null references organizations(id) on delete cascade`, RLS ligada, sem policy para anon/authenticated (só service_role), como as outras de cobrança.
- Tokens = input + output + cache_read + cache_write. Contam só linhas `chave_da_instalacao = true`. Sem backfill (default false).
- Entrada da cota em milhões com decimal ("3", "2,5"), gravada em tokens inteiros; null = sem limite.
- Admin client sempre filtra organization_id; Zod em todo input; audit em toda mutação; i18n como o repo exige (pt-BR, en, es); sem console.log.
- Verificação: `pnpm vitest run <dirs tocados>` (não o test:unit inteiro), `pnpm exec tsc --noEmit -p tsconfig.json`, eslint nos arquivos tocados. Sem Docker: `pnpm test:db` não roda aqui — escrever o invariante mesmo assim se o repo tiver padrão para isso, e dizer que não rodou.
- Commits terminam com linha em branco + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Nunca `.superpowers` no stage, nunca `git add -f`.

## Review Focus
- Organização sem assinatura / sem plano / plano com tokens nulo → ilimitado, nunca bloqueia.
- Organização usando credencial própria (BYOK) com cota zerada → não bloqueia nem conta.
- Falha ao ler o saldo (banco fora) → NÃO bloquear o atendimento (falha aberta) e registrar log.
- Troca de plano no meio do ciclo → cota do plano novo imediatamente.
- Aviso de 80/100% não repete a cada chamada (um por org+ciclo+limiar).

---

### Task 1: Banco — cota, origem da chamada, créditos e saldo

**Files:** Create migration 9138; Modify `supabase/baseline.sql` (apêndice), `lib/database.types.ts` (tipos das colunas/tabela/função novas); Create `lib/cobranca/tokens.ts` + `lib/cobranca/tokens.test.ts`.

**Interfaces — Produces:**
- Coluna `cobranca_planos.tokens_ia_mes bigint null check (tokens_ia_mes >= 1)`.
- Coluna `llm_calls.chave_da_instalacao boolean not null default false`.
- Tabela `cobranca_tokens_extras(id uuid pk, organization_id uuid not null fk cascade, quantidade bigint not null check (quantidade <> 0), origem text not null check (origem in ('admin','servico')), motivo text, criado_por uuid, created_at timestamptz default now())`, índice por organization_id.
- `public.fn_saldo_de_tokens(p_org uuid) returns jsonb` com chaves `cota_plano` (bigint|null), `usado_no_ciclo`, `extras_disponiveis`, `restante` (bigint|null; null = ilimitado), `inicio_do_ciclo`, `fim_do_ciclo`. Regra de extras da spec §Decisões 5: extras disponíveis = soma dos créditos − Σ max(0, usado_no_ciclo_i − cota_i) dos ciclos desde o deploy (aceitável aproximar pelo ciclo atual mais um acumulado de excedente gravado; a escolha e o porquê vão no report). restante = max(0, cota − usado) + extras, e quando usado > cota o excedente sai dos extras.
- TS: `lerSaldoDeTokens(admin: SupabaseClient, orgId: string): Promise<SaldoDeTokens>` em `lib/cobranca/tokens.ts`; `tokensParaMilhoes(n: number): string` ("3 mi", "1,2 mi", "500 mil") e `milhoesParaTokens(texto: string): number | null` (aceita vírgula).

- [ ] Testes de `milhoesParaTokens("3")===3_000_000`, `("2,5")===2_500_000`, `("")===null`, `("abc")` → null; `tokensParaMilhoes(1_200_000)==="1,2 mi"`, `(500_000)==="500 mil"`; `lerSaldoDeTokens` chama o RPC com a org e mapeia o jsonb (inclusive `restante: null` = ilimitado). Rodar → FAIL.
- [ ] Escrever migration + apêndice + tipos + `tokens.ts`. Rodar → PASS. Commit.

### Task 2: Gate no runModelCall

**Files:** Modify `lib/agent-engine/edge/llm/run-model-call.ts` (e o que resolve a credencial, `lib/ai/gateway-binding.ts`, só para expor se é chave da instalação); Create `lib/cobranca/gate-de-tokens.ts` + test; Modify os chamadores que precisam tratar o erro (turno do agente → hand-off existente; roteador → fallback sem IA; follow-up/resumo/avaliação/agente do sistema → pular e registrar motivo).

**Interfaces — Consumes:** `fn_saldo_de_tokens` (via pg Pool: `select public.fn_saldo_de_tokens($1)`). **Produces:** `class TokensEsgotadosError extends Error { code = "tokens_esgotados" }`; `conferirSaldoDeTokens(db: pg.Pool, orgId: string, agora?: number): Promise<"liberado"|"esgotado">` com cache em memória de 30 s por org e falha ABERTA (erro de leitura → "liberado" + log).

- [ ] Testes: chave da instalação + restante 0 → lança `TokensEsgotadosError` sem chamar o provedor; restante null → chama; BYOK com restante 0 → chama; leitura falhou → chama; segunda chamada em <30 s não consulta o banco; a linha de `llm_calls` gravada leva `chave_da_instalacao` correto nos dois casos; turno do agente com o erro faz hand-off sem mensagem ao cliente. Rodar → FAIL.
- [ ] Implementar. Rodar → PASS. Commit.

### Task 3: Painel admin — campo de tokens no plano e crédito manual

**Files:** Modify `app/admin/(protected)/cobranca/_planos.tsx`, `lib/schemas/cobranca-plano.ts`, a rota que salva o plano, `lib/cobranca/painel.ts` (listagem "Usuários: 1 · Números: 1 · IA: 3 mi tokens/mês"); aba Clientes do admin: botão "Creditar tokens" (quantidade em milhões, aceita negativo, motivo obrigatório) + rota POST que insere em `cobranca_tokens_extras` com `origem='admin'`, auditada, mesmo guard de papel das outras rotas do painel admin.

**Interfaces — Consumes:** `milhoesParaTokens`, `tokensParaMilhoes`, tabela da Task 1.

- [ ] Testes: schema aceita `tokens_ia_mes` e recusa < 1; form mostra "Tokens de IA por mês" e "Usuários incluídos", não mostra "Teto de uso de IA (US$)"; salvar plano antigo sem tocar no teto US$ preserva `teto_ia_usd_cents`; crédito sem motivo → 422; crédito grava a linha e o audit; quem não é admin da instalação → 403. Rodar → FAIL.
- [ ] Implementar. Rodar → PASS. Commit.

### Task 4: Cliente — barra de uso e avisos 80/100%

**Files:** Modify `app/app/settings/billing/page.tsx` (barra "1,2 mi de 3 mi tokens · renova em 12/01" + "Tokens extras: 500 mil"; ilimitado mostra "Tokens de IA: sem limite"); avisos: na rotina diária existente de cobrança (`lib/cobranca/rodada.ts`, ao lado de `avisarTetoDeIa`) e também na hora do bloqueio (Task 2 chama `avisarTokens(org, 100)` uma vez), item na Central (`agent_inbox_items`, kind novo `ia_tokens_80`/`ia_tokens_esgotados`, com dedupe por org+ciclo+limiar) e faixa no topo para admin/manager com botão "Comprar mais tokens" → `/app/settings/billing`. `.changes/planos-em-tokens.md` (capacidade_nova).

- [ ] Testes: barra com valores e com ilimitado; aviso 80% criado uma vez e não repetido no mesmo ciclo; aviso 100% idem; faixa aparece para admin, não para agent. Rodar → FAIL.
- [ ] Implementar. Rodar → PASS. Commit.
