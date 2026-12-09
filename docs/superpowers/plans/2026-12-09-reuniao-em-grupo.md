# Reunião em grupo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Novo agendamento com contatos extras e usuários da equipe (um evento Google com todos), telefone WhatsApp por atendente, e aviso de WhatsApp ao atendente quando a reunião é marcada, remarcada ou cancelada.

**Architecture:** Cada contato vira uma linha em `calendar_appointments` ligada por `meeting_group_id`; só a linha principal publica no Google com todos como convidados. Usuários ficam em `calendar_meeting_group_users`. O aviso ao atendente é um handler do `event_log` sobre os mesmos eventos do Aviso de agendamento, com config em `config_aviso_de_agendamento`.

**Tech Stack:** Next.js 16 route handlers, Supabase/Postgres (RLS), Zod, Vitest, React 19.

**Spec:** `docs/superpowers/specs/2026-12-09-reuniao-em-grupo-design.md`

## Global Constraints

- Toda tabela nova: `organization_id uuid not null references organizations(id) on delete cascade` + RLS `tenant_isolation_<tabela>_all` via `fn_user_org_ids()`.
- Admin client sempre filtra `organization_id` vindo da sessão, nunca do body.
- Toda função nova em `public`: `revoke execute ... from public, anon;` + grant só a `service_role`/`authenticated` conforme uso.
- Migration `supabase/migrations/20261209120000_9120_reuniao_em_grupo.sql` com linha `-- manifest:` no cabeçalho, idempotente, + o mesmo bloco no fim de `supabase/baseline.sql` rotulado `-- ---- reunião em grupo (migration 9120) ----`. Conferir o número com `pnpm checar:colisao-de-migration` antes do commit.
- Handler mutante: `requireSupportWrite(` antes do efeito; audit em toda mutação; Zod em todo body.
- Limites: até 20 `extra_contact_ids` e 20 `team_user_ids`; telefone em E.164 (`^\+[1-9]\d{7,14}$`).
- Janela de silêncio do aviso ao atendente: a mesma do Aviso de agendamento (`ehMadrugada`, 22h–7h).
- Texto da UI em pt-BR, com entradas nos dicionários es/en existentes.
- Sem `console.log`.

**Desvio da spec (chamada do plano):** a config do aviso ao atendente vai em colunas novas de `config_aviso_de_agendamento` (`atendente_enabled boolean default false`, `atendente_template text`), não em `organizations.settings` — é onde a config irmã já mora e o handler já lê essa linha.

## Review Focus

1. Contato extra igual ao principal, ou repetido na lista → recusado com 422 `validation_failed`, nada criado.
2. Usuário da equipe com acesso revogado ou de outra org → 422, nada criado.
3. Cancelar pela linha de um contato extra → cancela o grupo inteiro e o evento Google, um único aviso ao atendente.
4. Atendente sem telefone, ou aviso desligado → nenhum envio, nenhum erro; entrega registrada como `pulado`.
5. Reprocessamento do mesmo evento do `event_log` → não duplica o aviso ao atendente.

---

### Task 1: Schema (migration + baseline)

**Files:**
- Create: `supabase/migrations/20261209120000_9120_reuniao_em_grupo.sql`
- Modify: `supabase/baseline.sql` (apêndice no fim)
- Modify: `lib/database.types.ts`
- Test: `tests/invariants/reuniao-em-grupo.test.ts`

**Interfaces:**
- Produces:
  - tabela `calendar_meeting_groups(id uuid pk default gen_random_uuid(), organization_id, primary_appointment_id uuid not null references calendar_appointments(id) on delete cascade, created_by_user_id uuid, created_at timestamptz default now())`
  - `calendar_appointments.meeting_group_id uuid null references calendar_meeting_groups(id) on delete set null`, `calendar_appointments.google_publish_disabled boolean not null default false`
  - tabela `calendar_meeting_group_users(organization_id, group_id uuid references calendar_meeting_groups on delete cascade, user_id uuid not null, primary key (group_id, user_id))`
  - `user_organizations.whatsapp_phone text null` com check `whatsapp_phone ~ '^\+[1-9]\d{7,14}$'`
  - `config_aviso_de_agendamento.atendente_enabled boolean not null default false`, `.atendente_template text null`
  - `calendar_appointments.needs_google_push` recriada incluindo `and not google_publish_disabled`
  - função `fn_calendar_meeting_group_create(p_org uuid, p_actor uuid, p_primary uuid, p_extra_contacts uuid[], p_users uuid[]) returns jsonb` (`security definer`): valida limites, contatos da org e não repetidos, usuários com `user_organizations` ativo; cria o grupo; clona a linha principal uma vez por contato extra (mesmo horário, tipo, título, endereço, observação, owner) com `google_publish_disabled=true`; retorna `{group_id, appointment_ids: uuid[]}`. Erros: `raise ... errcode='22023'` com mensagem `meeting_group_invalid`.

- [ ] **Step 1: Write the failing invariant test** — casos: `cria grupo com 2 contatos extras e 1 usuário` (3 linhas com mesmo `meeting_group_id`, 2 com `google_publish_disabled`, `needs_google_push` false nas extras); `recusa contato repetido`; `recusa usuário de outra org`; `isolamento: org B não lê calendar_meeting_groups nem _users da org A`; `whatsapp_phone recusa '1699'`; `anon não executa fn_calendar_meeting_group_create`.
- [ ] **Step 2:** `pnpm test:db tests/invariants/reuniao-em-grupo.test.ts` → FAIL (tabela inexistente).
- [ ] **Step 3:** Escrever a migration (idempotente: `if not exists`, `create or replace`, `drop constraint if exists` antes de recriar check) e colar o mesmo bloco no apêndice do baseline. Recriar a coluna gerada `needs_google_push` exige `drop column ... ; add column ... generated always as (...) stored` — confira antes as dependências com `pg_depend` (a view `calendar_service_google_candidates` lê a coluna: recrie a view no mesmo bloco, copiando sua ÚLTIMA definição do baseline).
- [ ] **Step 4:** `pnpm test:db tests/invariants/reuniao-em-grupo.test.ts` → PASS; depois `pnpm test:db` inteiro → verde (install + update).
- [ ] **Step 5:** Regenerar/editar `lib/database.types.ts` com as colunas e tabelas novas; `pnpm typecheck` → 0 erros.
- [ ] **Step 6: Commit** `feat(agenda): schema da reunião em grupo e telefone do atendente`

### Task 2: Telefone WhatsApp do atendente

**Files:**
- Modify: `app/api/v1/attendants/availability/[user_id]/route.ts` (PATCH aceita `whatsapp_phone: string | null`)
- Modify: `app/app/team/_components/AttendantsClient.tsx` (coluna "WhatsApp")
- Test: `app/api/v1/attendants/availability/[user_id]/route.test.ts`

**Interfaces:**
- Consumes: `user_organizations.whatsapp_phone` (Task 1).
- Produces: GET da lista de atendentes devolve `whatsapp_phone` por atendente; PATCH grava.

- [ ] **Step 1: Tests** — `PATCH whatsapp_phone por admin grava e audita 'team.whatsapp_phone_changed'`; `PATCH por agent → 403`; `'+5516999990000' aceito, '16999' → 422`; `null limpa o campo`.
- [ ] **Step 2:** `pnpm vitest run app/api/v1/attendants` → FAIL.
- [ ] **Step 3:** Implementar no PATCH (Zod `z.string().regex(E164).nullable().optional()`, `requireRole('admin')` só quando o campo vem no body, update filtrado por `organization_id` da sessão + `user_id`). Adicionar a ação em `lib/audit/actions.ts`. Na tabela, coluna "WhatsApp" entre "Capacidade" e "Horário": input `tel` com placeholder `+55 16 99999-0000`, salva no blur via o mesmo `patch.mutate`, mostra só texto para não-admin.
- [ ] **Step 4:** `pnpm vitest run app/api/v1/attendants app/app/team` → PASS.
- [ ] **Step 5: Commit** `feat(equipe): telefone WhatsApp por atendente`

### Task 3: Criar reunião em grupo (API)

**Files:**
- Modify: `app/api/v1/agenda/agendamentos/_handler.ts` (`marcarAgendamentoHandler`)
- Modify: `app/api/v1/agenda/agendamentos/route.ts` (schema Zod)
- Test: `app/api/v1/agenda/agendamentos/route.test.ts`

**Interfaces:**
- Consumes: `fn_calendar_meeting_group_create` (Task 1).
- Produces: body aceita `extra_contact_ids?: string[]` e `team_user_ids?: string[]`; resposta ganha `meeting_group_id: string | null` e `group_appointment_ids: string[]`.

- [ ] **Step 1: Tests** — `sem extras: resposta igual à atual e meeting_group_id null`; `com 2 contatos e 1 usuário chama a função com a org da sessão e devolve 3 ids`; `21 contatos → 422`; `erro meeting_group_invalid da função → 422 validation_failed`; `audita 'agenda.grupo_criado'`.
- [ ] **Step 2:** `pnpm vitest run app/api/v1/agenda/agendamentos` → FAIL.
- [ ] **Step 3:** Depois da criação da linha principal (fluxo atual inalterado), se houver extras, chamar a RPC com o admin client; se falhar, cancelar a linha principal recém-criada (status `cancelled`, motivo `grupo_invalido`) e devolver 422 — o principal nunca fica órfão.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(agenda): criar reunião em grupo`

### Task 4: Google com todos os convidados

**Files:**
- Modify: `lib/agenda/google/evento.ts` (`participantesDoAgendamento`)
- Modify: `lib/agenda/google/sync-executor.ts:521,691` (montar a lista)
- Create: `lib/agenda/grupo.ts`
- Test: `lib/agenda/google/evento.test.ts`, `lib/agenda/grupo.test.ts`

**Interfaces:**
- Produces:
  - `participantesDoAgendamento(input: { contactEmail?, contactName?, guestEmail?, extras?: { email: string | null; nome?: string | null }[] }): ParticipanteDoAgendamento[]`
  - `lerConvidadosDoGrupo(db: SupabaseClient, org: string, groupId: string): Promise<{ email: string | null; nome: string | null }[]>` — contatos das linhas do grupo exceto a principal + e-mail (auth) dos usuários do grupo.

- [ ] **Step 1: Tests** — `extras entram depois do contato e do convidado`; `extras sem e-mail são pulados`; `e-mail repetido entre contato e usuário aparece uma vez (case-insensitive)`; `lerConvidadosDoGrupo filtra organization_id` (mock registra o `.eq('organization_id', org)`).
- [ ] **Step 2:** `pnpm vitest run lib/agenda` → FAIL.
- [ ] **Step 3:** Nos dois pontos do `sync-executor`, quando `a.meeting_group_id` existe, passar `extras: await lerConvidadosDoGrupo(...)`. E-mail de usuário via `db.auth.admin.getUserById`.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(agenda): evento Google do grupo convida todos`

### Task 5: Remarcar/cancelar em grupo

**Files:**
- Modify: `app/api/v1/agenda/agendamentos/_handler.ts` (`alterarAgendamentoHandler`, `cancelarAgendamentoHandler`)
- Test: `app/api/v1/agenda/agendamentos/[id]/route.test.ts`

**Interfaces:**
- Consumes: `meeting_group_id` (Task 1).

- [ ] **Step 1: Tests** — `remarcar uma linha do grupo move todas para o mesmo horário`; `cancelar pela linha extra cancela todas`; `linha sem grupo: comportamento atual`; `grupo já cancelado → agenda_ja_cancelado`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Ao alterar/cancelar uma linha com `meeting_group_id`, aplicar a mesma mudança às demais linhas do grupo (filtradas por org + group), mantendo os eventos que cada linha já emite hoje (lembrete/Meet/histórico por contato). A linha principal recebe o bump de revisão que dispara o push Google.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(agenda): remarcar e cancelar a reunião em grupo inteira`

### Task 6: Tela do Novo agendamento e detalhe

**Files:**
- Create: `app/app/agenda/_components/ParticipantesDoGrupo.tsx`
- Modify: `app/app/agenda/_client.tsx` (formulário e painel de detalhe)
- Test: `app/app/agenda/_components/ParticipantesDoGrupo.test.tsx`

**Interfaces:**
- Consumes: body/resposta da Task 3; `/api/v1/contacts?search=` e `/api/v1/team/assignable` (existentes).
- Produces: `<ParticipantesDoGrupo value={{ contatos, usuarios }} onChange principalId />`.

- [ ] **Step 1: Tests** — `adiciona contato e mostra chip com nome e e-mail`; `contato sem e-mail mostra 'sem e-mail — não receberá convite'`; `não deixa adicionar o contato principal`; `remove chip no ✕`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Seção "Participantes (opcional)" abaixo de "Quem será atendido", botões "+ Contato" e "+ Usuário da equipe"; envia `extra_contact_ids`/`team_user_ids`. No detalhe, lista "Participantes" quando há grupo. Dicionários es/en.
- [ ] **Step 4:** PASS; `pnpm typecheck && pnpm lint` → 0.
- [ ] **Step 5: Commit** `feat(agenda): participantes no Novo agendamento`

### Task 7: Aviso de mensagem atendente

**Files:**
- Create: `lib/agenda/aviso-ao-atendente.ts`, `lib/agenda/aviso-ao-atendente.handler.ts`
- Modify: `lib/event-log/register-handlers.ts`, `tests/unit/dispatcher-org-parada.test.ts`
- Modify: `app/api/v1/agenda/aviso/route.ts` (GET/PUT incluem `atendente_enabled`, `atendente_template`)
- Modify: `app/app/agenda/avisos/_components/AvisoDeAgendamento.tsx` (bloco novo)
- Test: `lib/agenda/aviso-ao-atendente.test.ts`

**Interfaces:**
- Consumes: `whatsapp_phone` (Task 2), `calendar_meeting_group_users` (Task 1), `EVENTOS_DO_AVISO_DE_AGENDAMENTO`, `ehMadrugada`, envio via a conexão de `config_aviso_de_agendamento` (reusar o remetente de `aviso-de-remetente.ts`).
- Produces:
  - `renderizarAvisoAoAtendente(template: string | null, v: { atendente; cliente; participantes; servico; data; hora; acao: 'marcado' | 'remarcado' | 'cancelado' }): string` — template vazio usa `"Olá {atendente}, reunião {acao}: {servico} com {participantes} em {data} às {hora}."`
  - `aplicaAvisoAoAtendente(deps, evento): Promise<{ enviados: number; pulados: { user_id: string; motivo: 'sem_telefone' | 'desligado' | 'sem_conexao' }[] }>`
  - `AVISO_AO_ATENDENTE_HANDLER_KEY = "agenda-aviso-ao-atendente.v1"`

- [ ] **Step 1: Tests** — `substitui todos os marcadores`; `template vazio usa o padrão`; `desligado → nenhum envio`; `só a linha principal do grupo dispara (linha extra ignora)`; `atendente sem telefone vai para pulados`; `madrugada adia como o aviso existente`; `mesmo evento duas vezes não reenvia` (chave `(group_id, acao, revision)` gravada em `entregas_de_aviso_de_agendamento` com alvo `atendente`).
- [ ] **Step 2:** `pnpm vitest run lib/agenda/aviso-ao-atendente.test.ts` → FAIL.
- [ ] **Step 3:** Implementar; registrar o handler e incluí-lo na lista de `dispatcher-org-parada.test.ts`. Se o vocabulário de alvo das entregas tiver CHECK no banco, incluir `atendente` na migration da Task 1 (confira antes). Bloco na tela: título "Aviso de mensagem atendente", interruptor "Avisar os atendentes da reunião no WhatsApp", textarea com os marcadores listados abaixo, "Salvar" e "Enviar teste" (manda ao telefone do próprio usuário; sem telefone, mensagem "Cadastre seu WhatsApp em Equipe › Atendimento").
- [ ] **Step 4:** `pnpm vitest run lib/agenda tests/unit/dispatcher-org-parada.test.ts app/api/v1/agenda` → PASS.
- [ ] **Step 5: Commit** `feat(agenda): aviso de mensagem ao atendente`

### Task 8: Verificação final

- [ ] `pnpm test:unit > vt.log 2>&1; echo exit=$?` — comparar falhas com a lista conhecida de falhas pré-existentes do fork; nenhuma nova.
- [ ] `pnpm test:db` verde.
- [ ] Prova pela tela (Playwright): criar reunião com 1 contato extra + 1 usuário, ver no detalhe, remarcar, cancelar; evidência em `evidence/reuniao-em-grupo/`.
- [ ] Fragmento em `.changes/` (`capacidade_nova`) e SQL da migration entregue ao usuário para rodar no Studio.
- [ ] Commit `chore(agenda): evidência e fragmento da reunião em grupo`
