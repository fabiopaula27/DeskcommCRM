# Celular no relatório, estrelas e conversas anteriores — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Contar respostas do celular no Relatório de atendimento (linha "Celular (sem atendente)"), mostrar a qualidade do agente em estrelas, e deixar o agente de atendimento avaliar conversas anteriores (janela configurável + botão "agora"), com notas datadas pela conversa.

**Architecture:** Migration 9137 faz forward-fix das funções `fn_rel_atend_*` (9136) e acrescenta `service_evaluations.conversa_em`. O agente ganha `evaluation_settings.janela_dias`; a seleção de candidatas usa essa janela; uma rota nova faz prévia e enfileiramento imediato limitado pelo limite diário. A UI do relatório ganha cartão e coluna de estrelas; a tela do agente ganha campo e botão.

**Tech Stack:** Next.js 16, React 19, TS, Zod, Vitest/RTL, Supabase/Postgres.

**Spec:** docs/superpowers/specs/2026-12-23-relatorio-celular-estrelas-design.md

## Global Constraints
- Migration `supabase/migrations/20261223160000_9137_relatorio_celular_estrelas.sql` com `-- manifest:` + bloco idempotente no baseline imediatamente ANTES do bloco `-- ---- VARREDURA anon … (migration 0116) ----` (e depois do bloco 9136). Confirmar 9137 livre em origin/main.
- Funções novas/alteradas em `public`: revoke de public, anon; mesmas grants da 9136.
- Resposta do celular = `direction='outbound' and sent_via='external_device' and sent_by_user_id is null`, mesmas exclusões (reação, sistema, histórico importado, campanha). Ela conta nos totais e por canal; NUNCA soma para atendente; aparece em atendentes como linha `user_id = null`, `origem = 'celular'`.
- Estrelas = round(nota/20 * 2)/2, de 0 a 5. Nota média e estrelas calculadas sobre `service_evaluations.conversa_em` no período.
- `conversa_em` = sent_at da última mensagem avaliada; backfill das linhas antigas = `created_at`.
- `janela_dias`: inteiro, padrão 30, mín 7, máx 90. Botão "agora": período até 90 dias, nunca passa do limite diário que já existe.
- i18n `t("literal")` + `es`; sem `t()` dinâmico; sem "pt-BR" fixo. Sem console.log. Rotas mutantes com `requireSupportWrite`, audit, Zod, manager+ (admin para o botão de avaliação? — usar o mesmo papel que edita o agente).
- `pnpm exec tsc --noEmit -p tsconfig.json` limpo (nunca tsconfig.typecheck.json).

## Review Focus
- Conversa respondida só pelo celular: aparece na 1ª resposta da equipe e na linha Celular, nunca soma para atendente.
- Mensagem da IA ou campanha via external_device não vira "celular".
- Organização sem agente de atendimento ativo → cartão mostra o aviso, sem erro.
- Botão "avaliar agora" clicado duas vezes não enfileira em dobro nem passa do limite diário.
- Banco sem 9137 (só 9136): rotas continuam funcionando (sem estrelas/celular) ou avisam, nunca 500.

---

### Task 1: Migration 9137 (SQL)
Files: migration 9137; `supabase/baseline.sql`; `lib/database.types.ts`; `tests/invariants/relatorio-de-atendimento-v2.test.ts` (estender).
- `fn_rel_atend_msg_celular(direction, sent_via, sent_by, type, metadata) → boolean` (regra acima).
- `fn_rel_atend_primeiras`: 1ª resposta = humana OU celular; `respondente` null quando celular; nova coluna `via_celular boolean`.
- `fn_rel_atend_escopo`: inalterado salvo uso.
- `fn_rel_atend_visao_geral`: soma `avaliacao: {nota_media, estrelas, avaliadas}` e `avaliacao_anterior` NÃO (a rota chama de novo para o período anterior); `respostas_celular` (nº de mensagens do celular no período).
- `fn_rel_atend_atendentes`: linha extra `{user_id:null, origem:'celular', mensagens_humanas, participacoes, primeira_resposta_media_s/mediana_s, demais 0}` quando houver; demais linhas com `origem:'equipe'` e `estrelas`. Nota por atendente passa a usar `conversa_em`.
- `fn_rel_atend_canais`: 1ª resposta inclui celular.
- `alter table service_evaluations add column if not exists conversa_em timestamptz`; backfill `update ... set conversa_em = created_at where conversa_em is null`; índice `(organization_id, conversa_em)`. Guardado com `to_regclass` (banco sem 9135 não quebra).
- Invariantes: conversa respondida só pelo celular → `recebidas 1`, 1ª resposta preenchida, linha celular com participação 1, nenhum atendente com participação; IA via external_device não conta; estrelas para nota 84 = 4.0? (84/20=4.2 → 4.0) e para 90 = 4.5.
- Commit `feat(relatorio-atendimento): celular e estrelas no SQL (9137)`.

### Task 2: Agente — janela, data da conversa e "avaliar agora"
Files: `lib/avaliacao-atendimento/{config.ts,candidatas.ts,executar.ts ou portas.ts}`(+tests); `app/api/v1/system-agents/[id]/avaliar-anteriores/route.ts` (+test).
- `evaluationSettingsSchema` ganha `janela_dias` (padrão 30, 7–90); normalização tolera ausência.
- `candidatas.ts`: janela = `janela_dias` do agente (substitui `JANELA_MAXIMA_MS` fixo).
- Gravação da avaliação preenche `conversa_em` (última mensagem avaliada); se a coluna não existir (42703), grava sem ela.
- Rota `GET ?dias=N` (prévia: `{total, cabem_hoje, limite_diario, ja_avaliadas}`) e `POST {dias}` (enfileira até `cabem_hoje`, reusa a mesma função de enfileirar da rotina e a mesma dedupe pending/running; devolve `{enfileiradas, restantes}`); papel = o que edita agente do sistema; `requireSupportWrite`; audit `atendimento.avaliacao_retroativa`; rate limit 3/min.
- Tests: janela 30 inclui conversa de 20 dias e exclui de 40; POST duas vezes seguidas não duplica; nunca passa do limite diário; `conversa_em` gravado.
- Commit `feat(avaliacao-atendimento): janela configurável e avaliar conversas anteriores`.

### Task 3: Rotas e chat do relatório
Files: `lib/relatorio-atendimento/{consulta.ts,chat.ts}` (+tests); rota visao-geral.
- `visao-geral` passa `avaliacao` atual e anterior; inclui `agente_atendimento_ativo: boolean` (existe `system_agents` kind='atendimento' ligado na org; tolera coluna ausente).
- `comNomesDosAtendentes` rotula a linha `origem:'celular'` como "Celular (sem atendente)" (via chave, a UI traduz).
- Ferramenta de avaliações do chat devolve `estrelas`; moldura do chat explica a linha celular.
- Tests correspondentes. Commit `feat(relatorio-atendimento): estrelas e celular nas rotas e no chat`.

### Task 4: UI do relatório
Files: `app/app/relatorio-de-atendimento/_components/*` (+tests).
- Componente `Estrelas` (0–5, meia estrela, `aria-label` "4,5 de 5 estrelas").
- Visão geral: cartão "Qualidade do atendimento" (estrelas, nº avaliadas, variação vs anterior). Sem agente ativo: aviso com link para a página de agentes do sistema. Agente ativo e 0 avaliadas: "Ainda sem avaliações neste período".
- Atendentes: coluna "Avaliação" com estrelas; linha "Celular (sem atendente)" no fim, com estilo discreto e tooltip "Respostas enviadas pelo WhatsApp do celular; o WhatsApp não informa quem enviou."
- Tests RTL. Commit `feat(relatorio-atendimento): estrelas e linha do celular na tela`.

### Task 5: UI do agente + fechamento
Files: `app/app/ai/system-agents/_components/ConfigDeAvaliacao.tsx` (+test), componente novo `AvaliarAnteriores.tsx` na tela do agente; `.changes/relatorio-celular-estrelas.md`.
- Campo "Avaliar conversas dos últimos N dias" (7–90).
- Botão "Avaliar conversas antigas agora" → diálogo: período (7–90), prévia (GET), texto "X conversas; Y cabem hoje no limite diário; o resto segue nos próximos dias", confirmar (POST), resultado.
- Fragmento `capacidade_nova` explicando celular, estrelas, conversas anteriores, migration 9137.
- Tests RTL. Commit `feat(avaliacao-atendimento): avaliar anteriores na tela do agente`.
