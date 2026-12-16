# Número principal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ao reconectar (mesmo telefone) ou trocar de número, os serviços passam da conexão arquivada para a nova, e a organização pode marcar uma conexão como principal.

**Architecture:** Uma função `security definer` no banco percorre o catálogo de FKs para `channel_sessions(id)` e repõe as referências da conexão arquivada na nova, numa transação. O TS chama a função automaticamente no primeiro pareamento com o mesmo telefone e por um botão manual. Selo `is_principal` com índice único parcial.

**Tech Stack:** Next.js 16 route handlers, Supabase (admin client), Postgres plpgsql, Zod, Vitest, React 19.

**Spec:** `docs/superpowers/specs/2026-12-16-numero-principal-design.md`

## Global Constraints

- Migration `supabase/migrations/20261216120000_9126_numero_principal.sql` com linha `-- manifest:`; mesmo conteúdo, idempotente, no apêndice do `supabase/baseline.sql` (bloco `-- ---- numero principal (migration 9126) ----`), ANTES do bloco final de varredura de segurança se houver um que precise ser o último.
- Função nova: `revoke execute ... from public, anon;` e `grant execute ... to service_role;`.
- Toda query com admin client filtra `organization_id` resolvido do cookie (`activeOrg.orgId`), nunca do body.
- Rotas mutantes: `requireSupportWrite(` antes do efeito, papel `admin`, Zod no body, audit em `api_audit_log`.
- Telefone comparado só por dígitos. Nada de telefone em audit/log.
- Antes de qualquer push: `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` exit 0.
- Edição de arquivo por Python no Windows: `io.open(..., newline='')`.
- Textos de UI novos com entrada em espanhol em `lib/i18n/dicionario.ts` (sem chave duplicada).

## Review Focus

1. Transferir de uma conexão de OUTRA organização ou de uma conexão ATIVA — a função recusa (erro), nada muda.
2. Conflito de unicidade na tabela de conversas (contato já tem conversa na nova) — a conversa antiga fica, a função não aborta.
3. Tabela 1-por-conexão (unique só em `channel_session_id`, ou com `organization_id`) — a linha da antiga vence e a padrão da nova some; nenhuma fica duplicada.
4. Primeiro pareamento grava `phone_number` com formatação diferente ("+55 (16) 9…" vs "5516…") — casa por dígitos.
5. GET de status rodando a cada poucos segundos com o telefone já gravado — não dispara transferência de novo.

---

### Task 1: Banco — selo e função de transferência

**Files:**
- Create: `supabase/migrations/20261216120000_9126_numero_principal.sql`
- Modify: `supabase/baseline.sql` (apêndice)
- Create: `tests/invariants/numero-principal.test.ts` (roda só em `pnpm test:db`)
- Create: `tests/unit/numero-principal-migration.test.ts`

**Interfaces:**
- Produces: coluna `channel_sessions.is_principal boolean not null default false`; índice `channel_sessions_principal_por_org` único em `(organization_id) where is_principal and archived_at is null`.
- Produces: `public.fn_transferir_servicos_do_canal(p_org uuid, p_de uuid, p_para uuid) returns jsonb` — objeto `{ "<tabela>.<coluna>": <linhas movidas>, ... }`. Erros: `raise exception ... using errcode = 'PT400'` com mensagens `canal_de_outra_org`, `origem_nao_arquivada`, `destino_arquivado`, `mesmo_canal`.

- [ ] **Step 1: Teste unit da migration (falha)** — `tests/unit/numero-principal-migration.test.ts` lê o arquivo da migration e o baseline e afirma: contém `-- manifest:`; contém `is_principal`; contém `create or replace function public.fn_transferir_servicos_do_canal`; contém `revoke execute on function public.fn_transferir_servicos_do_canal(uuid, uuid, uuid) from public, anon`; contém `grant execute on function public.fn_transferir_servicos_do_canal(uuid, uuid, uuid) to service_role`; o baseline contém o bloco `numero principal (migration 9126)`; a função usa `pg_constraint` (varredura pelo catálogo, sem lista fixa de tabelas com FK).
- [ ] **Step 2: Rodar** `pnpm vitest run tests/unit/numero-principal-migration.test.ts` — Expected: FAIL (arquivo não existe).
- [ ] **Step 3: Escrever a migration.** Corpo da função:
  1. valida as duas linhas em `channel_sessions` com `organization_id = p_org`; `p_de.archived_at is not null`; `p_para.archived_at is null`; `p_de <> p_para`;
  2. para cada FK (`pg_constraint contype='f'`, `confrelid='public.channel_sessions'::regclass`, uma coluna) exceto a própria `channel_sessions`: se a tabela tem unique (constraint ou índice único) cujas colunas são `{coluna}` ou `{organization_id, coluna}` → apaga as linhas de `p_para` e depois move as de `p_de` ("antiga vence"); senão → `update ... set col = p_para where col = p_de [and organization_id = p_org se a coluna existir]` dentro de bloco `begin ... exception when unique_violation` que, ao falhar, refaz linha a linha (cada linha em seu próprio `begin/exception`, deixando na antiga a que colide). SQL dinâmico com `format('%I')`;
  3. jsonb das automações: em `automation_rules` da org, troca `p_de` por `p_para` nas ações (`channel_session_id` dentro do jsonb de ações — o construtor confirma o nome da coluna em `create table if not exists public.automation_rules` e inclui qualquer outro jsonb que guarde id de conexão encontrado por `grep -rn "channel_session_id" lib --include=*.ts`, cada um com caso no invariante);
  4. se `p_de.is_principal`: `update channel_sessions set is_principal=false where organization_id=p_org and is_principal`, depois `is_principal=true` em `p_para` (e `false` em `p_de`);
  5. devolve as contagens.
  Copiar o mesmo conteúdo para o apêndice do baseline.
- [ ] **Step 4: Rodar** o teste unit — Expected: PASS.
- [ ] **Step 5: Invariante** `tests/invariants/numero-principal.test.ts` (padrão dos invariantes existentes): 2 orgs; org A com conexão arquivada X (com lembrete de agenda, aviso de agendamento, knob, conversa) e nova Y (com knob padrão e conversa do mesmo contato de outra conversa); chamar a função; afirmar referências em Y, knob de X venceu, conversa em colisão ficou em X, org B intocada, erro `canal_de_outra_org` ao misturar orgs, erro `origem_nao_arquivada` com X ativa. Não roda sem Docker: só `pnpm typecheck` precisa passar nele.
- [ ] **Step 6: Commit** `feat(canais): selo principal e transferencia de servicos (migration 9126)`.

### Task 2: Transferência no TS e disparo automático

**Files:**
- Create: `lib/channels/transferir-servicos.ts`, `lib/channels/transferir-servicos.test.ts`
- Modify: `app/api/v1/channel-sessions/[id]/route.ts` (GET, onde `patch.phone_number` é definido)
- Modify: `lib/channels/connect-evolution.ts` (onde `phone_number` é gravado)

**Interfaces:**
- Consumes: `fn_transferir_servicos_do_canal` (Task 1).
- Produces: `transferirServicos(admin: SupabaseClient, input: { orgId: string; de: string; para: string; actorUserId: string | null; requestId?: string }): Promise<{ ok: true; contagens: Record<string, number> } | { ok: false; motivo: string }>` — chama a RPC e grava audit `channel.services_transferred` com `{ de, para, contagens }`.
- Produces: `consolidarPorTelefone(admin, input: { orgId: string; novoId: string; telefone: string; actorUserId: string | null }): Promise<number>` — acha conexões da org com `archived_at is not null` e mesmos dígitos de `phone_number`, ordena por `archived_at` ascendente, chama `transferirServicos` para cada; devolve quantas transferiu. Nunca lança (erro vira log Sentry/estruturado e 0).

- [ ] **Step 1: Testes (falham)** com admin fake: `transferirServicos` chama `rpc("fn_transferir_servicos_do_canal", { p_org, p_de, p_para })` e audita sem telefone; erro da RPC → `{ ok:false, motivo }` sem audit; `consolidarPorTelefone` casa "+55 (16) 99999-0000" com "5516999990000", chama na ordem da mais antiga, ignora outra org e conexões não arquivadas; telefone vazio → 0 sem consulta.
- [ ] **Step 2: Rodar** `pnpm vitest run lib/channels/transferir-servicos.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implementar** e ligar o disparo: no GET de status e no `connect-evolution`, SÓ quando o telefone está sendo gravado agora (antes vazio ou diferente) e a gravação deu certo, chamar `consolidarPorTelefone` sem bloquear a resposta em caso de erro.
- [ ] **Step 4: Rodar** os testes do arquivo e os testes existentes de `app/api/v1/channel-sessions` e `lib/channels` — Expected: PASS; acrescentar caso no teste do GET existente: telefone já igual → `consolidarPorTelefone` não é chamado.
- [ ] **Step 5: Commit** `feat(canais): servicos seguem o mesmo telefone ao reconectar`.

### Task 3: Rotas "assumir" e "principal"

**Files:**
- Create: `app/api/v1/channel-sessions/[id]/assumir/route.ts` (+ `.test.ts`)
- Create: `app/api/v1/channel-sessions/[id]/principal/route.ts` (+ `.test.ts`)
- Modify: `lib/auth/public-paths.ts` só se as rotas irmãs exigirem (seguir o padrão de `[id]/reconnect`).

**Interfaces:**
- Consumes: `transferirServicos` (Task 2).
- Produces: `POST /api/v1/channel-sessions/{id}/assumir` body `{ de: uuid }` → `ok({ contagens })`; erros `fail("not_found")` (conexão de outra org), `fail("validation_failed")`, 409 `origem_nao_arquivada`/`destino_arquivado`.
- Produces: `POST /api/v1/channel-sessions/{id}/principal` body `{ principal: boolean }` → `ok({ id, is_principal })`; recusa conexão arquivada (409 `canal_arquivado`); ao marcar, desmarca as outras da org antes.
- Produces: GET da lista de conexões (rota existente) passa a devolver `is_principal`, e a lista de conexões arquivadas com referências para o bloco "Assumir": campo `assumiveis: { id, phone_number, label }[]` na resposta da conexão ativa ou rota GET `[id]/assumir` — o construtor escolhe a que encaixar no `ConnectionsClient` e registra.

- [ ] **Step 1: Testes (falham)** seguindo o padrão do teste de `[id]/reconnect`: papel abaixo de admin → 403; sem `requireSupportWrite` → cerca `tests/unit/suporte-cobertura-de-efeitos.test.ts` reprova; org vem do cookie; body inválido → 400; sucesso audita.
- [ ] **Step 2: Rodar** — Expected: FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** os testes novos + `pnpm vitest run tests/unit/suporte-cobertura-de-efeitos.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(canais): assumir servicos e marcar principal`.

### Task 4: Tela de Conexões e pré-seleção

**Files:**
- Modify: `app/app/.../ConnectionsClient.tsx` (localizar por `grep -rln "ConnectionsClient" app`), seu teste
- Modify: `app/app/settings/tenant/agenda/_client.tsx`, `app/app/agenda/avisos/_components/AvisoDeAgendamento.tsx`
- Modify: `lib/i18n/dicionario.ts`

**Interfaces:**
- Consumes: rotas da Task 3, `is_principal` na lista.

- [ ] **Step 1: Testes (falham):** a conexão principal mostra o selo "Principal"; "Marcar como principal" chama a rota; conexão conectada com arquiváveis mostra "Assumir os serviços de {número}" e, após confirmar, chama `assumir` e mostra "Serviços transferidos."; na agenda e no aviso de agendamento, sem escolha salva, o seletor vem com a conexão principal.
- [ ] **Step 2: Rodar** — Expected: FAIL.
- [ ] **Step 3: Implementar** (confirmação diz: "Os lembretes da agenda, avisos, automações, campanhas, agentes e conversas de {número antigo} passam a usar este número.").
- [ ] **Step 4: Rodar** os testes das três telas e `tests/unit/i18n-espanhol*` (só os casos dos textos novos precisam passar) — Expected: PASS.
- [ ] **Step 5: Commit** `feat(canais): selo principal e assumir servicos na tela de conexoes`.

### Task 5: Verificação final

- [ ] `pnpm vitest run lib/channels app/api/v1/channel-sessions app/app/settings tests/unit/numero-principal-migration.test.ts tests/unit/suporte-cobertura-de-efeitos.test.ts` — Expected: PASS.
- [ ] `npx eslint` nos arquivos tocados — Expected: 0 erros.
- [ ] `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` — Expected: exit 0.
- [ ] Fragmento em `.changes/` (efeito `capacidade_nova`).
