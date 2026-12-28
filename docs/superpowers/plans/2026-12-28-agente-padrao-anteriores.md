# Agente padrão — Verificar negócios anteriores — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development.

**Goal:** botão no agente padrão que enfileira rodadas retroativas com um subconjunto de ações escolhido.
**Architecture:** espelhar `app/api/v1/ai/system-agents/[id]/avaliar-anteriores/route.ts` + `lib/avaliacao-atendimento/{candidatas,enfileirar,anteriores}.ts` + `app/app/ai/system-agents/_components/AvaliarAnteriores.tsx`, para `kind === "padrao"`, com `payload.modo = "retroativo"` e `payload.acoes`.
**Spec:** docs/superpowers/specs/2026-12-28-agente-padrao-anteriores-design.md

## Global Constraints
- Sem migration. Sem console.log. `t()` + `es` em `lib/i18n/dicionario.ts`. `.changes/agente-padrao-anteriores.md` (capacidade_nova).
- Rota: `/api/v1/ai/system-agents/[id]/verificar-anteriores`. GET `?dias=N` → `{ total, total_limitado, cabem_hoje, limite_diario }`; POST `{ dias: int 7..90, acoes: string[] (>=1, subconjunto de CHAVES_DE_PERMISSAO) }` → `{ enfileiradas, ja_na_fila, ha_mais, cabem_hoje }`. Agente inexistente/outra org → 404; agente `atendimento` → 409 `agente_de_atendimento`; `acoes` vazio ou chave inválida → 422.
- Org e papel da sessão (mesmo guard da rota `avaliar-anteriores`); admin client sempre `.eq("organization_id", orgId)`; requireSupportWrite antes do efeito no POST; audit `system_agent.retroativo_enfileirado` (registrar em `lib/audit/actions.ts`).
- Candidatas: conversas não-grupo dos funis do agente (`pipeline_ids`) com `last_message_at` nos últimos N dias; teto 200; não enfileira o que já está pending/running para a mesma conversa+agente; `source_event_id` determinístico agente+conversa+última mensagem+dia UTC+"retroativo".
- Runtime (`system-agent-turn.ts`): `payload.modo === "retroativo"` → permissões efetivas = `{...permissoesDoAgente}` com cada chave booleana `&&` `acoes.includes(chave)`; `produtos_fonte` mantido. Payload sem `modo` → comportamento atual inalterado. Agente `atendimento` com modo retroativo → pulado.
- UI: só no agente padrão; checkboxes só das permissões ligadas; padrão marcado = produtos, etiquetas, campos, nota (se ligadas); demais desmarcadas; nenhuma marcada → botão desabilitado; dias 7–90 padrão 30.

## Review Focus
- Rodada retroativa com `mover_etapa` desmarcado nunca move etapa mesmo se o agente tem a permissão.
- Permissão desligada no agente mas enviada em `acoes` (forjada) → não liga.
- Dois cliques/POSTs simultâneos → não duplica jobs.
- Limite diário quase cheio → enfileira só o que cabe e diz `ha_mais`.
- Agente sem funis → total 0, botão de rodar desabilitado com explicação.

### Task 1: Backend (rota + seleção + runtime)
**Files:** create `lib/agente-do-sistema/anteriores.ts` (+test), `app/api/v1/ai/system-agents/[id]/verificar-anteriores/route.ts` (+test); modify `lib/agent-engine/agent/system-agent-turn.ts` (+test), `lib/audit/actions.ts`. Reaproveite `candidatas.ts`/`enfileirar.ts` onde der (generalize sem quebrar o atendimento).
- [ ] Testes primeiro (veja falhar): permissões efetivas (interseção; forjada não liga; sem modo inalterado); GET/POST contratos e erros acima; dedupe source_event_id; corte pelo limite diário.
- [ ] Implementar; `pnpm vitest run lib/agente-do-sistema lib/avaliacao-atendimento lib/agent-engine/agent app/api/v1/ai/system-agents tests/unit/suporte-cobertura-de-efeitos.test.ts` (pré-existentes nesse último: contacts ai-summary, rascunho-por-audio, conversations resumo); tsc 0; commit.

### Task 2: Tela
**Files:** create `app/app/ai/system-agents/_components/VerificarAnteriores.tsx` (+test); modify `app/app/ai/system-agents/_form.tsx`; i18n; `.changes/agente-padrao-anteriores.md`.
- [ ] Testes RTL primeiro: aparece só no padrão; lista só permissões ligadas com os padrões de marcação; nada marcado → desabilitado; prévia busca GET com dias; POST envia dias+acoes; mostra resultado.
- [ ] Implementar; `pnpm vitest run app/app/ai/system-agents`; tsc 0; commit.
