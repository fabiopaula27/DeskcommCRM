# Task 1 — Migration 9137 (SQL) — report

## Files
- supabase/migrations/20261223160000_9137_relatorio_celular_estrelas.sql (new, `-- manifest:` header)
- supabase/baseline.sql — block "relatório: celular e estrelas (migration 9137)" after the 9136 block and right before VARREDURA anon (0116); plus a small DDL-only block "service_evaluations.conversa_em (migration 9137)" at the END of the file, after the 9135 block. That second block is needed: in the baseline, the 9135 block (which creates service_evaluations) comes AFTER the varredura, so on a fresh install the first block's to_regclass guard finds no table. The second block creates no function, so the varredura test still passes.
- lib/database.types.ts — `conversa_em: string | null` on service_evaluations Row/Insert/Update.
- tests/invariants/relatorio-de-atendimento-v2.test.ts — new describe "9137 — celular e estrelas" (own org c9137…).

## SQL
- `fn_rel_atend_msg_celular(direction, sent_via, sent_by, type, metadata) → boolean`: outbound + external_device + sent_by null, with the same exclusions as msg_humana (reaction/system/historico_importado/campaign_id). Grants: authenticated, service_role.
- `fn_rel_atend_estrelas(numeric) → numeric`: round(n/20*2)/2, clamped 0..5, null→null. Grants: authenticated, service_role.
- `fn_rel_atend_avaliacoes(org, from, to, canal, user, setor, por_user bool) → jsonb` (internal, service_role only). Uses dynamic EXECUTE; filters on `coalesce(conversa_em, created_at)` (falls back to created_at if the column is missing); no table → `{nota_media:null, estrelas:null, avaliadas:0}` / `{}`.
- `fn_rel_atend_primeiras`: drop + create. New column `via_celular boolean`. First reply = human OR phone; `respondente` is null for a phone reply.
- `fn_rel_atend_escopo`, `fn_rel_atend_autorizar`, `fn_rel_atend_msg_humana`: unchanged.
- The three public functions keep the same signatures and grants.

## JSON shapes (new fields only; everything else as in 9136)

### fn_rel_atend_visao_geral
```json
{
  "...9136 fields...": "",
  "respostas_celular": 3,
  "avaliacao": { "nota_media": 84.00, "estrelas": 4.0, "avaliadas": 1 }
}
```
- `primeira_resposta_media_s`/`_mediana_s`, `recebidas` etc. now count phone replies as replies.
- `avaliacao` has no previous-period value: the route calls the function again with the previous period to get the delta.
- Without service_evaluations: `{"nota_media": null, "estrelas": null, "avaliadas": 0}`.

### fn_rel_atend_atendentes (array)
Team row:
```json
{ "user_id": "uuid", "origem": "equipe", "recebidos": 0, "assumidos": 0, "participacoes": 0,
  "concluidos": 0, "pendentes": 0, "transferencias_feitas": 0, "transferencias_recebidas": 0,
  "mensagens_humanas": 0, "primeira_resposta_media_s": 60, "primeira_resposta_mediana_s": 60,
  "nota_media_avaliacao": 84.00, "estrelas": 4.0 }
```
The phone row is appended LAST. It appears only when p_user is null and at least one phone message exists in the period:
```json
{ "user_id": null, "origem": "celular", "recebidos": 0, "assumidos": 0, "participacoes": 1,
  "concluidos": 0, "pendentes": 0, "transferencias_feitas": 0, "transferencias_recebidas": 0,
  "mensagens_humanas": 1, "primeira_resposta_media_s": 120, "primeira_resposta_mediana_s": 120,
  "nota_media_avaliacao": null, "estrelas": null }
```
Per-user grades now filter on conversa_em. A team row's own first-reply time excludes phone first replies.

### fn_rel_atend_canais
The shape is unchanged. First reply per channel now includes phone replies.

## Banco sem 9137
The routes must treat `respostas_celular`, `avaliacao`, `origem` and `estrelas` as optional, because 9136-only databases do not return them.

## Verification
- Not run: test:db (no Docker/Postgres here). The SQL was checked by reading only, and the CI test:db is the real proof.
- `pnpm vitest run` manifest + varredura + baseline* tests: 62/63. The one failure is the pre-existing manifest failure on 9110–9118.
- `pnpm exec tsc --noEmit -p tsconfig.json`: clean.

## Concerns
- The brief and spec say to backfill conversa_em with created_at. The 9135 table already has `ultima_mensagem_em`, which is closer to "data da conversa". I kept created_at as instructed. coalesce(ultima_mensagem_em, created_at) may be the better choice.
- Task 2+ (the app write path) must fill conversa_em on insert. Until then, rows written with null conversa_em are read as created_at, via the coalesce.
