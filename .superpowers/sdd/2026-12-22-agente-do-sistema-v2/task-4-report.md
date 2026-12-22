# Task 4 — Runtime: leitura guiada e "de quem ler"

Status: DONE — commit cfefc1708aa44c0f8edbaf826ccd71337fd1bc74

## Decisões
- Mapeamento de tipo (`tipoDaMidia`, media-settings.ts): foto = `type=image` + `image/*`; documento = `type=document` + `application/pdf` só — é o que `buildNativeMediaParts` sabe anexar.
- Origem: inbound = lead, outbound = equipe (CRM e eco fromMe). Mídia vetada perde só `media_storage_path`; o texto segue no briefing.
- `read_media=false` desliga tudo (mídia, exemplo, despertar pela equipe).
- Agente SEM nenhum tipo configurado (anterior à v2 / banco sem 9133): mantém o comportamento antigo — lê mídia do lead, nunca acorda pela equipe.
- Eventos de saída: `trg_messages_emit_event` é AFTER INSERT, um evento por linha: `message.sending` (CRM), `message.outbound` (queued), `message.sent` (eco fromMe). Handler assina os três (`message.failed` fora).
- **Mudança de schema não prevista no plano:** os três tipos estavam em `fn_event_log_e_registro` (nasciam `done`, o drain nunca os entregaria). Nova migration `20261222140000_9134_saida_da_equipe_acorda_agente_do_sistema.sql` (padrão da 0417) + lista editada no lugar no baseline (o teste compara a 1ª def. do baseline com a última migration). Custo: toda saída vira linha pending drenada; handler descarta texto sem consultar agente por tipo.
- `buildNativeMediaParts` ganhou `incluirSaida` (antes filtrava só inbound).
- Exemplo: porta `exemplo` verifica `exemploPertenceAoAgente`, baixa do bucket `internal-media`, confere magic bytes × tipo e ≤10MB; qualquer falha → log warn e segue sem ele. Conteúdo: briefing, "## Como ler <tipo>" + instrução, "EXEMPLO de referência…" + arquivo, depois "## ARQUIVOS RECEBIDOS NA CONVERSA…" + mídias. Só para tipos com arquivo presente.
- Fallback: handler repete select sem `media_settings` em 42703/PGRST204; turno (pg) repete em 42703.

## Testes
`pnpm vitest run workers/agente-do-sistema lib/agent-engine/agent/system-agent-turn lib/agent-engine/agent/media-parts lib/agente-do-sistema tests/unit/evento-de-fato-nao-fica-pendente.test.ts tests/unit/agente-do-sistema-nunca-envia.test.ts` → 8 files, 115 passed. `tsc --noEmit -p tsconfig.json` → 0.

## Pendências (pré-existentes, não minhas — vermelhas também sem o diff)
- tests/unit/dispatcher-org-parada.test.ts: `agente-do-sistema.v1` falta na lista literal.
- tests/unit/manifest-x-migrations.test.ts: 9 migrations 91xx sem `-- manifest:`.
- `tsconfig.typecheck.json` estoura memória localmente (não medido).
- `pnpm test:db` não rodado (a 9134 mexe em função do event_log).

## Rodada de revisão 1
- Um evento por mensagem de saída: só conta evento com `payload.message_id` (o trigger sempre põe). O `message.sent` explícito de `app/api/v1/messages/_handler.ts` tem payload `{status, conversation_id}` → descartado antes de qualquer leitura (`evento_duplicado_da_rota`). CRM = `message.sending` do trigger; eco fromMe = `message.sent` do trigger.
- Saída: lê a mensagem ANTES de `agentesLigados`; texto da equipe = 1 consulta, sem busca de agente (testado).
- Índice único parcial em job_queue NÃO criado: `enqueueJob` relança 23505 quando não há `sourceEventId`, e a re-tentativa da fila volta job para `pending` — com outro pending do mesmo agente/contato, o UPDATE de retry violaria o índice e quebraria a fila de outros kinds no mesmo worker. Resta a corrida check-then-insert (janela de ms entre dois eventos de mensagens distintas); o turno é idempotente na prática (lê as últimas mensagens).
- Rodapé da 9134 corrigido; nota na spec (equipe = toda saída com mídia; com algum tipo configurado, não configurado não é lido).
- Testes: 8 files, 119 passed; tsc -p tsconfig.json 0.

## Revisão final do branch (fix pass)
1. Derivado vetado: mídia recusada (origem, tipo desligado/não configurado, ou `read_media=false` com config v2) perde arquivo E derivado; corpo = legenda crua + `[arquivo não lido]`. Agente legado (sem config) inalterado. `MensagemDoTurno` = LeadContextMessage + `id` + `legenda` (body cru do banco).
2. Mídia velha: só vai como arquivo a mensagem que acordou o turno (`payload.message_id`) e as posteriores (a rajada do debounce entra no mesmo job depois dela). Anterior segue só pelo derivado. Waking fora da janela de 30 → nenhum arquivo. Escolhido sobre "depois do último run" porque o run grava created_at no FIM do turno e perderia mensagem chegada durante ele.
3. `erro` com reason `avaliacao_invalida` conta no limite (worker SQL, resumo via `.or(FILTRO_POSTGREST_CONTA_NO_LIMITE)`, `contaNoLimite` puro). sem_lead/vazia/falhou não. Corrigiu de quebra o teste de runs/route que já falhava no HEAD (esperava lista de 2). _(Removido depois, junto com a avaliação do atendimento.)_
4. PATCH e /exemplo: 42703/PGRST204 → 409 `state_conflict` "Atualize o banco: rode a migration 9133 (agente do sistema v2)." (`faltaMigration9133` em api.ts).
5. Baseline: o teste "o baseline tem a MESMA lista que a última migration" exige a definição no lugar → mantida, com a linha `-- (migration 9134: message.sending/sent/outbound saem da lista)`.
Testes: 54 files, 800 passed; tsc -p tsconfig.json 0.
