# Task 6 report

Status: DONE (with concerns).

- New `app/app/agenda/_components/ParticipantesDoGrupo.tsx` (+ 5 tests): chips, "+ Contato" (reuses `/api/v1/agenda/vinculos?q=`), "+ Usuario da equipe" (reuses the `pessoas` list `_client` already loads), principal excluded, "sem e-mail — nao recebera convite" warning.
- `_client.tsx`: section under "Quem sera atendido"; sends `extra_contact_ids`/`team_user_ids` (omitted when empty); hidden for `tipo.servico` with explanation; reset after booking. `NovoAgendamento` type extended.
- `GET /api/v1/agenda/vinculos`: contacts now carry `email` (needed for the warning).
- `GET /api/v1/agenda/agendamentos/[id]`: adds `group` (via new `lib/agenda/participantes-do-grupo.ts`, org-filtered, tested): contacts (principal flagged) + team_user_ids.
- Detail panel lists "Participantes"; team names resolved via `usePessoasDaAgenda`.
- `MeetDoCompromisso`: shows skipped / failed contacts by name from deliver response.
- i18n: es in dicionario.ts, en in en.json (existing keys reused; duplicates removed).

Tests: app/app/agenda, app/api/v1/agenda, components/agenda, lib/agenda, hooks, i18n lotes/nao-defasa: 407 passed. navegacao-completude passes.
Pre-existing failures unrelated (also fail without my change): tailwind-tokens (3), i18n-espanhol-cobre-a-tela (3, 202 untranslated elsewhere).
Typecheck: no new errors (pre-existing in aviso-de-agendamento.test, evolution ingest.test, rodada.test, channel-capability-matrix). eslint: 0 errors; 3 pre-existing warnings in _client.

Concerns: team-user chips show no e-mail warning (assignable list exposes no e-mail by LGPD design). Detail GET `group` has no route-level test (loader unit-tested). Not verified via browser (QA visual) here.
