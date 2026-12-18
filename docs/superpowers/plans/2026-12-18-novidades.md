# Novidades Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admin publica novidades em `/admin/novidades`; todo usuário vê na janela "Novidades" do topo, com não lidas por usuário.

**Architecture:** Duas tabelas de plataforma (`platform_news`, `platform_news_reads`), rotas `/api/v1/admin/novidades` (escrita do admin) e `/api/v1/novidades` (leitura e "visto" do usuário), página admin e componente de topo com React Query.

**Tech Stack:** Next.js 16 route handlers, Zod, Supabase admin client, React 19, React Query, Vitest + RTL.

**Spec:** docs/superpowers/specs/2026-12-18-novidades-design.md

## Global Constraints
- Tipos: `funcao` | `correcao`. Rótulos: "Novas funções" / "Correções".
- Título 1–120, resumo 1–280, itens 0–20 strings de 1–200 (trim, linhas vazias descartadas).
- Página da janela: 10 itens; ordenação `created_at desc, id desc`; cursor base64url `{created_at,id}`.
- Escrita admin: `requirePlatformAdminEscrita()` e erro via `falhaDaEscritaDePlatformAdmin(err, requestId)`; audit `platform_admin.novidade_criada|novidade_editada|novidade_apagada` com `actingAsPlatformAdmin: true`, `bypassedRls: true`.
- Todo handler mutante de `app/api/v1` chama `requireSupportWrite(` antes do efeito.
- Usuário vem de `createClient().auth.getUser()`; sem sessão → 401 `unauthorized`.
- Respostas com `ok()`/`fail()`; textos de UI via `t()` com entrada `es` em `lib/i18n/dicionario.ts`.
- Migration `supabase/migrations/20261218150000_9129_novidades.sql` + apêndice idempotente no `supabase/baseline.sql` + `-- manifest:`.

## Review Focus
- Usuário sem sessão chamando `/api/v1/novidades` → 401, nunca lista.
- `support_readonly` tentando criar → 403 `forbidden_scope`.
- Marcar como visto um id que não existe → ignorado, 200, sem erro de FK.
- Apagar novidade já lida → as leituras somem junto (cascade), contador não fica negativo.
- Itens com linhas em branco → descartadas, não viram tópicos vazios.

---

### Task 1: Schema

**Files:**
- Create: `supabase/migrations/20261218150000_9129_novidades.sql`
- Modify: `supabase/baseline.sql` (apêndice `-- ---- novidades (migration 9129) ----`)

**Interfaces:**
- Produces: `public.platform_news(id uuid pk default gen_random_uuid(), tipo text not null check (tipo in ('funcao','correcao')), titulo text not null, resumo text not null, itens jsonb not null default '[]', created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`, index `(created_at desc, id desc)`;
  `public.platform_news_reads(news_id uuid references platform_news(id) on delete cascade, user_id uuid references auth.users(id) on delete cascade, read_at timestamptz not null default now(), primary key (news_id, user_id))`.
  Ambas `enable row level security`, sem policy; `revoke all ... from anon, authenticated`.

- [ ] Step 1: escrever a migration idempotente (`create table if not exists`, `create index if not exists`), com `-- manifest: tabelas de novidades da plataforma e leitura por usuário`.
- [ ] Step 2: copiar o mesmo bloco ao fim do baseline.
- [ ] Step 3: `pnpm vitest run tests/unit/manifest-x-migrations.test.ts` — Expected: nenhuma falha nova citando 9129.
- [ ] Step 4: commit `feat(novidades): schema`.

### Task 2: Domínio e rotas de admin

**Files:**
- Create: `lib/novidades/schema.ts`, `lib/novidades/schema.test.ts`
- Create: `app/api/v1/admin/novidades/route.ts` (GET lista, POST cria), `app/api/v1/admin/novidades/[id]/route.ts` (PATCH, DELETE)
- Create: `app/api/v1/admin/novidades/route.test.ts`
- Modify: `lib/audit/actions.ts` (3 ações)

**Interfaces:**
- Produces: `TIPOS_DE_NOVIDADE = ["funcao","correcao"] as const`, `type TipoDeNovidade`, `novidadeSchema` (Zod; `itens` aceita `string[]` ou string multilinha, normaliza com trim e descarta vazias), `type Novidade = { id; tipo; titulo; resumo; itens: string[]; created_at }`.
- Admin GET → `ok(Novidade[])` (até 200, mais recentes primeiro). POST → 201 `ok(Novidade)`. PATCH parcial → `ok(Novidade)`; 404 se não existe. DELETE → `ok({ id })`.

- [ ] Step 1: testes de `novidadeSchema`: título vazio reprova; `itens: "a\n\n b "` vira `["a","b"]`; 21 itens reprova; tipo `"outro"` reprova.
- [ ] Step 2: rodar, ver falhar; implementar; ver passar.
- [ ] Step 3: teste de rota com mocks de `requirePlatformAdminEscrita` (lança `EscritaDePlatformAdminNegada("forbidden_scope")` → 403) e de admin client (POST válido → 201 e `audit` chamado com `platform_admin.novidade_criada`; body inválido → 400 `validation_error`).
- [ ] Step 4: implementar rotas; `pnpm vitest run lib/novidades app/api/v1/admin/novidades tests/unit/suporte-cobertura-de-efeitos.test.ts tests/unit/admin-escrita-exige-scope-full.test.ts` — Expected: verdes exceto as 3 falhas pré-existentes conhecidas do suporte.
- [ ] Step 5: commit.

### Task 3: Rotas do usuário

**Files:**
- Create: `app/api/v1/novidades/route.ts` (GET), `app/api/v1/novidades/vistas/route.ts` (POST)
- Create: `app/api/v1/novidades/route.test.ts`

**Interfaces:**
- GET `?tipo=funcao|correcao&filtro=todas|nao_lidas&cursor=` → `ok(Array<Novidade & { lida: boolean }>, { cursor: string|null, has_more: boolean, nao_lidas: { funcao: number, correcao: number } })`.
- POST body `{ ids: uuid[] (1–100) } | { todas: true, tipo?: TipoDeNovidade }` → `ok({ marcadas: number })`; upsert em `platform_news_reads` com `ignoreDuplicates`; ids inexistentes filtrados antes contra `platform_news`.

- [ ] Step 1: testes: sem usuário → 401; GET marca `lida` conforme as leituras do usuário; `filtro=nao_lidas` exclui lidas; POST com id inexistente → 200 `marcadas: 0`.
- [ ] Step 2: ver falhar; implementar; ver passar (`pnpm vitest run app/api/v1/novidades`).
- [ ] Step 3: commit.

### Task 4: Página admin e menu

**Files:**
- Create: `app/admin/(protected)/novidades/page.tsx`, `app/admin/(protected)/novidades/_client.tsx`, `_client.test.tsx`
- Modify: `lib/admin/navegacao.ts` (entrada logo após `/admin/inbox`: label "Novidades", descrição "Avisos de funções novas e correções para todas as empresas", grupo `operacao`, ícone `Megaphone` de `@/lib/ui/icons` — adicionar o reexport se faltar)

**Interfaces:** consome as rotas da Task 2.

- [ ] Step 1: teste do client: renderiza lista vinda do fetch; formulário com Tipo, Título, Resumo, "Itens (um por linha)"; "Publicar" faz POST com o body certo; "Apagar" pede confirmação.
- [ ] Step 2: ver falhar; implementar; ver passar; `pnpm vitest run tests/unit/admin-navegacao-completude.test.ts` verde.
- [ ] Step 3: commit.

### Task 5: Botão e janela no topo

**Files:**
- Create: `components/shell/Novidades.tsx`, `components/shell/Novidades.test.tsx`
- Modify: `components/shell/TopBar.tsx` (render `<Novidades />` entre `<CanaisNoTopo />` e `<AlertsBell />`)
- Modify: `lib/i18n/dicionario.ts` (todas as strings novas com `es`)
- Create: `.changes/novidades.md` (`capacidade_nova`, "Requer rodar o SQL da migration 9129.")

**Interfaces:** consome Task 3. Botão com `aria-label` "Novidades", badge com soma de `nao_lidas` (oculta quando 0). Dialog: abas "Novas funções" / "Correções"; filtro "Todas" / "Não lidas"; lista; detalhe com título, data, resumo e `<ul>` dos itens; "Marcar como visto", "Marcar tudo como visto" (`todas:true, tipo` da aba), "Carregar mais" quando `has_more`. Após marcar, invalida a query.

- [ ] Step 1: testes: badge mostra 3 quando `nao_lidas {funcao:2, correcao:1}`; clicar abre e mostra itens da aba; "Marcar tudo como visto" faz POST `{todas:true,tipo:"funcao"}`; "Carregar mais" passa o cursor.
- [ ] Step 2: ver falhar; implementar; ver passar.
- [ ] Step 3: tsc (`NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`) exit 0; eslint nos arquivos tocados exit 0; i18n sem chave nova faltando (contagem segue 284).
- [ ] Step 4: commit.
