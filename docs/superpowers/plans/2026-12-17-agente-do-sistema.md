# Agente do sistema — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a silent AI that reads lead conversations (including photos and PDFs) and operates the CRM per free-text instructions, without ever sending messages.

**Architecture:**
- **Config and history.** Two new tenant tables hold the configuration (`system_agents`) and the run history (`system_agent_runs`).
- **Enqueue.** An `event_log` handler on `message.received` enqueues one `system_agent_turn` job per (agent, contact), with `run_after = now()+60s`.
- **Run.** A worker handler executes the turn:
  - context: the last 30 messages plus up to 4 media items;
  - model: `runModelCall`;
  - tools: a closed allowlist derived from permissions;
  - guards: pipeline scope, won/lost, recent human change;
  - output: a recorded run.
- **UI.** The pages under `/app/ai/system-agents` manage agents and show the history.

**Tech Stack:** Next.js 16 route handlers, Zod, Supabase admin client / pg, Vitest, the agent-engine worker (`job_queue`, `runModelCall`, `buildMcpTurnTools`, `buildNativeMediaParts`), event-log dispatcher.

**Spec:** `docs/superpowers/specs/2026-12-17-agente-do-sistema-design.md`

## Global Constraints

- **Tenancy.**
  - Every table has `organization_id uuid not null references organizations(id) on delete cascade`.
  - RLS policy `tenant_isolation_<table>_all` uses `fn_user_org_ids()`.
  - Every admin or pg query filters `organization_id`. The org comes from the job, cookie or session, never from the body.
- **Migration.** File `supabase/migrations/20261217120000_9127_agente_do_sistema.sql`. It needs:
  - a `-- manifest:` header line;
  - the same SQL appended idempotently to `supabase/baseline.sql` as block `-- ---- agente do sistema (migration 9127) ----`;
  - no `BEGIN`/`COMMIT`.
  - Any new function: `revoke execute ... from public, anon`.
- **Never sends.** No send tool may ever be in the agent's toolset: `crm_send_whatsapp_message`, `crm_start_conversation_and_send`, `send_message`, or any `*_send*`. Never delete.
- **Permissions.** Keys and defaults, verbatim:
  - default on: `mover_etapa`, `etiquetas`, `campos`, `nota`;
  - default off: `responsavel`, `tarefa`, `central`, `ganho_perda`.
- **Defaults.**
  - `daily_run_limit` default **500**, editable from 1 to 100000. The day is counted in the org timezone (`fusoDaOrganizacao`).
  - `read_media` default true.
  - Debounce 60 s.
  - Context: the last 30 messages and at most 4 media items.
  - Recent human change window: 10 min.
  - History retention: 90 days.
- **Run outcomes, verbatim:**
  - `agiu`
  - `nada_a_fazer`
  - `pulado:desligado`
  - `pulado:sem_lead`
  - `pulado:limite_diario`
  - `pulado:orcamento`
  - `pulado:mudanca_humana_recente`
  - `erro`
- **No transcript storage.** The history stores actions and reason, never message text.
- **Destination: core.** With zero agents nothing changes.
- **Doctrine.**
  - No provider names outside `lib/channels`.
  - No `console.log`.
  - Every mutating `app/api/v1` handler calls `requireSupportWrite(` before the effect and writes one `api_audit_log` entry.
- **UI copy.** Portuguese (pt-BR) with Spanish entries in `lib/i18n/dicionario.ts` for every `t()`. Limit notice text: "Limite diário atingido — volta amanhã".

## Review Focus

1. **Moves outside scope.** If the model calls `crm_move_lead_stage` to a stage of another pipeline, or to a won/lost stage without `ganho_perda`, the call is refused with a teaching error and nothing moves. Test in Task 4.
2. **Stale config.** An agent disabled, or with its pipelines changed, during the 60 s debounce skips with `pulado:desligado` / `pulado:sem_lead`, because config is re-read at execution. Test in Task 4.
3. **Message bursts.** 5 messages in 30 s produce one job per (agent, contact), not five. Test in Task 3.
4. **Counting on the limit.** The run that would be #501 of the day is skipped. Runs from yesterday in the org timezone don't count. Test in Task 2.
5. **Group messages.** A group conversation (`message.group_received` / `is_group`) never enqueues. Test in Task 3.

---

### Task 1: Schema (migration + baseline)

**Files:**
- Create: `supabase/migrations/20261217120000_9127_agente_do_sistema.sql`
- Modify: `supabase/baseline.sql` (append block)
- Test: `tests/invariants/agente-do-sistema.test.ts`, `tests/unit/agente-do-sistema-schema.test.ts`

**Interfaces — Produces:**

`system_agents`:
- `id uuid pk default gen_random_uuid()`
- `organization_id`
- `name text not null check (length between 1 and 120)`
- `enabled bool not null default false`
- `instructions text not null default '' check (length <= 20000)`
- `credential_id uuid null references ai_credentials(id) on delete set null` (use the real credentials table name from baseline)
- `model text null`
- `pipeline_ids uuid[] not null default '{}'`
- `permissions jsonb not null default '{"mover_etapa":true,"etiquetas":true,"campos":true,"nota":true,"responsavel":false,"tarefa":false,"central":false,"ganho_perda":false}'`
- `read_media bool not null default true`
- `daily_run_limit int not null default 500 check (between 1 and 100000)`
- `created_by uuid`, `created_at`, `updated_at`

`system_agent_runs`:
- `id`
- `organization_id`
- `system_agent_id references system_agents on delete cascade`
- `contact_id uuid null references contacts on delete set null`
- `lead_id uuid null`, `conversation_id uuid null`
- `job_id uuid null`
- `outcome text not null check (outcome in (<the 8 outcomes>))`
- `actions jsonb not null default '[]'`
- `reason text null check (length <= 2000)`
- `input_tokens int`, `output_tokens int`, `cost_usd_micros bigint`
- `created_at timestamptz not null default now()`
- Index `(organization_id, system_agent_id, created_at desc)`.

Other schema changes:
- `job_queue` kind CHECKs (both the kind list and the `contact_id is not null` CHECK) gain `'system_agent_turn'`. Edit from the **last** definition in baseline: find it with `rfind`, never the first occurrence.
- `fn_lgpd_cascade_redact_contact`, redefined from its **last** definition: also clears `reason` and `actions` of that contact's runs (`set reason = null, actions = '[]'`).

- [ ] **Step 1:** Write `tests/unit/agente-do-sistema-schema.test.ts`. It reads the migration and the baseline appendix and asserts:
  - both create the two tables;
  - both carry the RLS policy names `tenant_isolation_system_agents_all` and `tenant_isolation_system_agent_runs_all`;
  - `'system_agent_turn'` is in the job kind CHECK;
  - the default `daily_run_limit` is 500;
  - a `-- manifest:` line exists.
- [ ] **Step 2:** Run `pnpm vitest run tests/unit/agente-do-sistema-schema.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Write the migration and the baseline appendix: idempotent, constraints added via `do $$ ... if not exists`.
- [ ] **Step 4:** Write the invariant `tests/invariants/agente-do-sistema.test.ts`. It sets up 2 orgs and asserts that a user of org A sees neither org B's agents nor its runs. Copy the pattern of an existing RLS invariant. This test can't run locally (no Postgres); say so in the report.
- [ ] **Step 5:** Run the step-1 test plus `tests/unit/manifest-x-migrations.test.ts`. Expected: PASS for 9127. Pre-existing failures for 9110–9118 are known.
- [ ] **Step 6:** Commit `feat(agente-do-sistema): tabelas e fila`.

### Task 2: Pure rules

**Files:**
- Create: `lib/agente-do-sistema/regras.ts`
- Create: `lib/agente-do-sistema/config.ts`
- Test: `lib/agente-do-sistema/regras.test.ts`

**Interfaces — Produces:**

From `config.ts`:
- `PERMISSOES_PADRAO`
- `type Permissoes = Record<'mover_etapa'|'etiquetas'|'campos'|'nota'|'responsavel'|'tarefa'|'central'|'ganho_perda', boolean>`
- `systemAgentInputSchema` (Zod, for POST/PATCH):
  - name 1..120;
  - instructions ≤ 20000;
  - pipeline_ids uuid[] ≤ 50;
  - permissions partial merged over defaults;
  - read_media;
  - daily_run_limit int 1..100000;
  - enabled;
  - credential_id/model nullable.

From `regras.ts`:
- `ferramentasPermitidas(p: Permissoes): string[]`. Always includes `crm_get_lead`, `crm_list_stages`, `crm_list_tags`. Adds by permission:
  - `mover_etapa` → `crm_move_lead_stage`;
  - `etiquetas` → `crm_manage_tags`;
  - `campos` → `crm_update_lead`, `crm_propose_lead_fields_from_document`;
  - `nota` → `registrar_nota`;
  - `responsavel` → `crm_assign_conversation`;
  - `tarefa` → `criar_tarefa`;
  - `central` → `abrir_aviso_central`;
  - `ganho_perda` adds no tool (it widens `crm_move_lead_stage`).
- `FERRAMENTAS_PROIBIDAS: readonly string[]`: every send tool name plus anything matching `/send|enviar|delete|archive|apagar/`. `ferramentasPermitidas` never returns one.
- `dentroDoLimite(execucoesHoje: number, limite: number): boolean` → `execucoesHoje < limite`.
- `inicioDoDia(agora: Date, fuso: string): Date`: start of the day in the org timezone.
- `mudancaHumanaRecente(atividades: {tipo:'etapa'|'etiqueta', ator:'usuario'|'agente'|'sistema'|null, em:string}[], campo:'etapa'|'etiqueta', agora: Date): boolean`. True if some activity of that field has `ator !== 'agente' && ator !== 'sistema'` (so null counts as human) within the last 10 min.
- `podeMoverPara(etapa:{pipeline_id:string, kind:'open'|'won'|'lost'}, agente:{pipeline_ids:string[], permissions:Permissoes}): {ok:true}|{ok:false, motivo:'outro_funil'|'ganho_perda_sem_permissao'}`.

- [ ] **Step 1:** Write tests:
  - default permissions give exactly the 8 tools: 3 reads plus move, tags, the 2 field tools, and `registrar_nota`;
  - all-on never includes a forbidden tool;
  - `dentroDoLimite(499,500)` is true and `(500,500)` is false;
  - `inicioDoDia` for 2026-12-17T02:30Z in `America/Sao_Paulo` gives 2026-12-16T03:00Z;
  - `mudancaHumanaRecente`: user 5 min ago → true; user 11 min ago → false; null actor 2 min ago → true; agent 1 min ago → false;
  - `podeMoverPara`: other pipeline → `outro_funil`; won without permission → `ganho_perda_sem_permissao`; won with permission → ok;
  - the schema rejects `daily_run_limit` 0 and 100001 and keeps omitted permissions at defaults.
- [ ] **Step 2:** Run `pnpm vitest run lib/agente-do-sistema`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(agente-do-sistema): regras puras`.

### Task 3: Enqueue on inbound message

**Files:**
- Create: `workers/agente-do-sistema.handler.ts`
- Modify: `lib/event-log/register-handlers.ts`, `lib/agent-engine/queue/queue.ts` (kind union + payload type)
- Test: `workers/agente-do-sistema.handler.test.ts`

**Interfaces:**
- Consumes `ferramentasPermitidas` (not needed here) and the Task 1 tables.
- Produces an `EventHandler` with `key "agente-do-sistema.v1"` and `events: ["message.received"]`.
- Job kind `'system_agent_turn'` with payload `{ system_agent_id: string, conversation_id: string, message_id: string }`, `leadId` = contact id, `runAfter` = now+60 s.

Steps:
- [ ] **Step 1:** Write tests, using a fake db as sibling handler tests do:
  - an enabled agent whose `pipeline_ids` contains the contact's active lead pipeline → 1 job enqueued with `run_after` ≈ +60 s;
  - a disabled agent → none;
  - lead in another pipeline → none;
  - a group conversation → none;
  - an outbound / fromMe event → none;
  - 5 events for the same contact while a `queued` `system_agent_turn` for the same agent and contact exists → no new job (dedup by lookup of `status='queued'` with `payload->>'system_agent_id'`);
  - two agents on the same pipeline → 2 jobs.
- [ ] **Step 2:** Run `pnpm vitest run workers/agente-do-sistema.handler.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement, following `workers/ai-sentiment-worker.handler.ts`, and register it in `register-handlers.ts`. All queries filter `organization_id`.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(agente-do-sistema): enfileira na mensagem recebida`.

### Task 4: The turn handler

**Files:**
- Create: `lib/agent-engine/agent/system-agent-turn.ts`
- Create: `lib/agent-engine/agent/system-agent-tools.ts` (the 3 local tools plus wrappers)
- Modify: `workers/agent-worker/main.ts` (`handlers.set("system_agent_turn", createSystemAgentTurnHandler(turnDeps))`)
- Test: `lib/agent-engine/agent/system-agent-turn.test.ts`, `tests/unit/agente-do-sistema-nunca-envia.test.ts`

**Interfaces:**
- Consumes Task 2 rules, Task 3 payload, `runModelCall`, `buildMcpTurnTools`, `buildNativeMediaParts({maxItems:4})`, `fusoDaOrganizacao`, `emitAgentActivityForContact`, `insertInboxItem`, the `crm_tasks` creation from `lib/automation/actions/create-task.ts`.
- Produces `createSystemAgentTurnHandler(deps: InboundTurnDeps)` and `registrarExecucao(pool, run)`.

Flow, in this order. Each skip writes one `system_agent_runs` row:
1. Re-read the agent with org filter. Missing or disabled → `pulado:desligado`.
2. Count today's runs (from `inicioDoDia`, org timezone), excluding `pulado:*`. If `!dentroDoLimite` → `pulado:limite_diario`.
3. Org AI kill switch or spend budget exhausted (the same check inbound-turn uses) → `pulado:orcamento`.
4. The contact's active lead in `pipeline_ids` (`resolveActiveLeadForContact`). None → `pulado:sem_lead`.
5. Build the context:
   - last 30 messages;
   - media if `read_media`;
   - lead card (stage, tags, custom fields);
   - stages of the agent's pipelines;
   - system prompt = fixed frame + owner instructions. The frame says: you never write to the client; act only when the conversation justifies it; explain the reason in one sentence.
6. Tools:
   - start from `buildMcpTurnTools` filtered to `ferramentasPermitidas(permissions)`, plus the local tools;
   - wrap `crm_move_lead_stage` with `podeMoverPara` and `mudancaHumanaRecente('etapa')`;
   - wrap `crm_manage_tags` with `mudancaHumanaRecente('etiqueta')`;
   - a refusal returns `{ok:false, erro_de_ensino}` and is recorded as a skipped action.
7. Run the model. Record: `agiu` if any write succeeded, else `nada_a_fazer`. Store actions `[ {ferramenta, alvo, resumo} ]`, the reason (the model's final text truncated to 2000), tokens and cost. Exception → `erro` and rethrow, so the queue retries.
8. For `agiu`, emit a lead activity "Agente do sistema: <resumo>".

Local tools:
- `registrar_nota`: a lead timeline note with actor agent;
- `criar_tarefa`;
- `abrir_aviso_central`: `insertInboxItem` kind `system_agent_alert`. Check its CHECK constraint; if the kind isn't allowed, reuse an existing generic kind and record a ruling.

- [ ] **Step 1:** Write tests with fakes:
  - each skip outcome: disabled, limit 500 reached, budget, no lead;
  - a move to another pipeline is refused and nothing moves;
  - won without permission is refused;
  - a human moved the stage 5 min ago → move refused, tags still allowed;
  - a successful move → outcome `agiu`, one activity emitted, the run contains no message text;
  - an exception → `erro` row plus rethrow.
- [ ] **Step 2:** Write the fence `tests/unit/agente-do-sistema-nunca-envia.test.ts`. It reads the source and asserts that `system-agent-turn.ts` and `system-agent-tools.ts` reference no name in `FERRAMENTAS_PROIBIDAS`, and that the toolset passes through `ferramentasPermitidas`.
- [ ] **Step 3:** Run both tests. Expected: FAIL.
- [ ] **Step 4:** Implement and register the handler in the worker.
- [ ] **Step 5:** Run `pnpm vitest run lib/agent-engine/agent/system-agent-turn.test.ts tests/unit/agente-do-sistema-nunca-envia.test.ts lib/agente-do-sistema`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(agente-do-sistema): turno silencioso`.

### Task 5: API

**Files:**
- Create: `app/api/v1/ai/system-agents/route.ts` (GET list, POST)
- Create: `app/api/v1/ai/system-agents/[id]/route.ts` (GET, PATCH, DELETE)
- Create: `app/api/v1/ai/system-agents/[id]/runs/route.ts` (GET, the last 100 plus a 7-day summary)
- Test: `route.test.ts` co-located with each route

Rules:
- Follow `app/api/v1/ai/routers` for auth, wrappers and RBAC.
- Read: `manager`. Write: `admin`.
- MFA debt check as siblings do.
- Mutations call `requireSupportWrite(` first and write audit actions `system_agent.created`, `system_agent.updated`, `system_agent.deleted`.
- Validate `pipeline_ids` and `credential_id` belong to the org → otherwise 422.
- The 7-day summary returns `{ execucoes, agiu, custo_usd_micros, limite_atingido_hoje: boolean }`.

- [ ] **Step 1:** Write tests:
  - POST without a name → 422;
  - another org's pipeline → 422;
  - an agent role → 403;
  - a successful POST → audit written;
  - PATCH `daily_run_limit` to 800 is persisted;
  - GET runs never exposes message text and contains the summary fields.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS. Also run `tests/unit/suporte-cobertura-de-efeitos.test.ts`; it must not add failures for these routes.
- [ ] **Step 5:** Commit `feat(agente-do-sistema): api`.

### Task 6: UI + navigation

**Files:**
- Create: `app/app/ai/system-agents/page.tsx` (list: name, on/off, pipelines, runs and cost over 7 days, limit notice)
- Create: `app/app/ai/system-agents/[id]/page.tsx` + `_form.tsx` (editor plus history)
- Modify: `lib/navigation/catalogo.ts`. Add an entry: `href "/app/ai/system-agents"`, label "Agente do sistema", group `"ia"`, section "Montar o agente", `minRole "manager"`, with a description of what it does.
- Modify: the `/app/ai` hub page if it lists cards.
- Modify: `lib/i18n/dicionario.ts`.
- Test: `app/app/ai/system-agents/_form.test.tsx`

Copy that must appear:
- the form fields: Nome, Ligado, Instruções, Credencial / Modelo, Funis, Permissões (8 toggles with pt labels), Ler fotos e documentos, Limite diário de execuções (number input, default 500);
- "Este agente nunca envia mensagens ao cliente.";
- "Limite diário atingido — volta amanhã";
- a warning when another agent covers the same pipeline.

History table: when, lead, outcome (in pt), actions, reason.

- [ ] **Step 1:** Write tests:
  - the form renders the 8 permission toggles with default state on/on/on/on/off/off/off/off;
  - the limit input shows 500 and saves 800 via PATCH;
  - the limit notice shows when `limite_atingido_hoje`;
  - the overlap warning shows.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement, following the `app/app/ai/routers` pages.
- [ ] **Step 4:** Run the form tests plus `tests/unit/navegacao-completude.test.ts` and `tests/unit/i18n-espanhol-cobre-a-tela.test.ts`. Expected: PASS, no new missing entries. The 284 pre-existing ones are known.
- [ ] **Step 5:** Commit `feat(agente-do-sistema): tela`.

### Task 7: Retention + final check

**Files:**
- Modify: `app/api/v1/cron/data-retention/route.ts` (or the retention policy it calls). Delete `system_agent_runs` older than 90 days, filtered per org, batched like siblings. Add the constant to `lib/retencao/politica.ts`.
- Create: `.changes/agente-do-sistema.md` with `impacto: capacidade_nova`, `secao: adicionado`, saying it requires migration 9127.
- Test: extend the existing data-retention test.

- [ ] **Step 1:** Write a test: runs at 91 days are deleted, runs at 89 days are kept. Run it; expected FAIL. Then implement; expected PASS.
- [ ] **Step 2:** Final verification:
  - `pnpm vitest run lib/agente-do-sistema lib/agent-engine workers/agente-do-sistema.handler.test.ts app/api/v1/ai/system-agents app/app/ai/system-agents app/api/v1/cron tests/unit/agente-do-sistema-nunca-envia.test.ts tests/unit/agente-do-sistema-schema.test.ts tests/unit/navegacao-completude.test.ts tests/unit/cron-audita-so-quando-ha-efeito.test.ts`. Expected: exit 0.
  - eslint on the touched files: 0 errors.
  - `pnpm lint:channels`: only the known hits.
  - `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`: exit 0.
- [ ] **Step 3:** Commit `feat(agente-do-sistema): retencao e fragmento`.
