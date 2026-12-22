# Agente do sistema v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Nota (2026-12-22):** a avaliação do atendimento (Task 5 e as partes de `permissions.avaliar`, `evaluate_after_minutes` e desfecho `avaliacao` das Tasks 2–3) foi removida a pedido do dono antes do merge. O plano abaixo fica como registro.

**Goal:** Agente do sistema com seletor Empresa/Modelo/Chave, leitura guiada de foto/documento (exemplo + instrução + "de quem ler") e avaliação do atendimento.

**Architecture:** UI em `app/app/ai/system-agents/_form.tsx`; API em `app/api/v1/ai/system-agents/**` + `lib/agente-do-sistema/api.ts`; runtime em `workers/agente-do-sistema.handler.ts` e `lib/agent-engine/agent/system-agent-turn.ts`; avaliação num cron novo no padrão de `app/api/v1/cron/lead-sem-resposta/route.ts`.

**Tech Stack:** Next.js 16, React 19, TS, Zod, Vitest, Supabase (Postgres + Storage).

**Spec:** docs/superpowers/specs/2026-12-22-agente-do-sistema-v2-design.md

## Global Constraints
- Toda consulta com service role filtra `organization_id` vindo de fonte confiável (sessão/event_log), nunca do body.
- Schema: migration `supabase/migrations/20261222130000_9133_agente_do_sistema_v2.sql` com linha `-- manifest:` + MESMO bloco idempotente no fim de `supabase/baseline.sql` (`-- ---- agente do sistema v2 (migration 9133) ----`). Só `add column if not exists` / constraint com `drop ... if exists` antes.
- Colunas novas: `system_agents.media_settings jsonb not null default '{}'::jsonb`, `system_agents.evaluate_after_minutes int not null default 120` com check `between 30 and 10080`.
- `media_settings` = `{ foto?: {ativo: boolean, origem: "equipe"|"lead"|"ambos", instrucao: string (≤2000), exemplo_path: string|null}, documento?: {...} }`; origem padrão `"equipe"`.
- `permissions.avaliar` boolean, padrão `false`.
- Exemplo: ≤ 10 MB; foto = image/jpeg|png|webp; documento = application/pdf. Bucket privado já usado pelo sistema; caminho `<org>/system-agents/<agente>/<tipo>-exemplo.<ext>`.
- Avaliação: nota 0–10 + comentário (o que foi bem / o que melhorar) como nota na linha do tempo do lead e linha em `system_agent_runs` com `outcome='avaliacao'`, `actions` `[{"tipo":"avaliacao","nota":N,"comentario":"…","atendente_id":uuid|null}]`. Conta no `daily_run_limit`. Cron sem efeito não audita; com efeito audita.
- Toda string de tela via `t("literal")` com entrada `es` em `lib/i18n/dicionario.ts`.
- Mutação de API: `requireSupportWrite(` antes do efeito + audit log.
- `pnpm typecheck` (tsconfig.json inteiro) com zero erros novos — o build do CI usa o projeto inteiro.

## Review Focus
- Agente com "Padrão da organização" (sem credencial/modelo) continua funcionando e abre a tela sem campo em branco.
- Arquivo do lead com origem "Só da equipe" NÃO é lido (e vice-versa).
- Agente que não aceita arquivo da equipe NÃO acorda com mensagem enviada pela equipe (sem custo novo).
- Conversa avaliada, depois parada sem mensagem nova: não é avaliada de novo.
- Banco sem a 9133 aplicada não derruba a tela do agente (ler colunas novas com fallback ou falhar com mensagem clara) — decisão do implementador, registrada.

---

### Task 1: Empresa de IA → Modelo → Chave na tela do agente do sistema

**Files:** Modify `app/app/ai/system-agents/_form.tsx`, `app/app/ai/system-agents/[id]/page.tsx` (se precisar passar provedores oferecidos); Test `app/app/ai/system-agents/_form.test.tsx`.

**Interfaces:** Consome `ModelPicker` (`app/app/ai/agents/[id]/_components/ModelPicker.tsx`), `PROVEDORES` e o padrão de "A inteligência que ele usa" de `AgentForm.tsx`. Grava as colunas existentes `credential_id`, `model`.

- [ ] Teste: renderiza "Empresa de inteligência artificial", "Modelo" e "Chave de acesso"; trocar a empresa filtra as chaves pelo provedor; escolher "Padrão da organização" grava `credential_id: null, model: null`.
- [ ] Rodar: falha.
- [ ] Implementar: seletor de empresa (opção "Padrão da organização" + provedores oferecidos), `ModelPicker` do provedor, chaves filtradas pelo provedor. Empresa inicial = provedor da credencial gravada, senão do modelo gravado, senão "Padrão".
- [ ] Rodar o teste e `pnpm exec tsc --noEmit -p tsconfig.json`: verdes.
- [ ] Commit.

### Task 2: Schema + API (media_settings, evaluate_after_minutes, permissions.avaliar)

**Files:** Create migration 9133; Modify `supabase/baseline.sql`, `lib/agente-do-sistema/api.ts` (colunas), `app/api/v1/ai/system-agents/route.ts` e `[id]/route.ts` (Zod), `lib/database.types.ts`. Create `lib/agente-do-sistema/media-settings.ts` (Zod `mediaSettingsSchema` + `normalizarMediaSettings(x: unknown): MediaSettings`). Create rota `app/api/v1/ai/system-agents/[id]/exemplo/route.ts` (POST multipart `tipo`=foto|documento + `arquivo`; DELETE `?tipo=`). Tests ao lado.

**Interfaces:** Produz `MediaSettings`, `TipoDeMidia = "foto"|"documento"`, `Origem = "equipe"|"lead"|"ambos"`, `normalizarMediaSettings`. Rota de exemplo devolve `{ data: { exemplo_path } }`.

- [ ] Testes: schema aceita/recusa (instrução > 2000, origem inválida); normalizar preenche origem "equipe"; PATCH grava `media_settings`/`evaluate_after_minutes` (30..10080) e `permissions.avaliar`; rota de exemplo recusa MIME errado e > 10 MB, filtra org, audita.
- [ ] Implementar; migration + baseline idênticos e idempotentes.
- [ ] `pnpm vitest run` nos arquivos + `tests/unit/manifest-x-migrations.test.ts` sem falha nova + tsc projeto inteiro.
- [ ] Commit.

### Task 3: Tela — subopções Foto/Documento e avaliação

**Files:** Modify `app/app/ai/system-agents/_form.tsx` (+ teste).

**Interfaces:** Consome Task 2 (`MediaSettings`, rota de exemplo, campos novos no PATCH).

- [ ] Testes: com "Ler fotos e documentos" ligado aparecem Foto/Documento; tipo ligado mostra "De quem ler" (Só da equipe | Só do lead | Dos dois; padrão Só da equipe), envio de exemplo e "Instrução para a IA"; desligado esconde; permissão "Avaliar o atendimento" mostra "Avaliar depois de X horas paradas" (horas na tela, minutos no banco).
- [ ] Implementar; salvar envia `media_settings`, `evaluate_after_minutes`, `permissions.avaliar`.
- [ ] Testes + tsc verdes. Commit.

### Task 4: Runtime — leitura guiada e "de quem ler"

**Files:** Modify `workers/agente-do-sistema.handler.ts`, `lib/agent-engine/agent/system-agent-turn.ts` (+ testes existentes ao lado).

**Interfaces:** Consome `normalizarMediaSettings`.

- [ ] Testes: handler também enfileira em evento de mensagem ENVIADA pela equipe com mídia (descobrir o evento certo: `message.sent`/`message.outbound` e eco `fromMe`) somente se algum tipo ligado tiver origem equipe|ambos e a mídia for do tipo; mensagem de texto da equipe não enfileira; turno só passa à IA as mídias cuja direção casa com a origem do tipo (inbound=lead, outbound=equipe), anexa o exemplo (URL assinada / bytes do Storage) e a instrução do tipo.
- [ ] Implementar mantendo debounce/dedupe atuais.
- [ ] Testes + tsc verdes. Commit.

### Task 5: Avaliação do atendimento (cron)

**Files:** Create `app/api/v1/cron/avaliar-atendimento/route.ts`, `lib/agente-do-sistema/avaliacao.ts` (+ testes); registrar no `scheduler` de `docker-compose.prod.yml` (a cada 10 min, como os outros) e em `scripts/dev-crons.ts`.

**Interfaces:** Consome credencial/modelo do agente como o turno faz; grava nota na timeline do lead pelo mesmo caminho que a permissão "Escrever nota".

- [ ] Testes: seleciona conversas de leads em funil do agente, última mensagem há > `evaluate_after_minutes`, sem run `avaliacao` posterior à última mensagem; respeita `permissions.avaliar` e `enabled`; respeita `daily_run_limit`; resposta da IA inválida não grava; rodada vazia não audita (`tests/unit/cron-audita-so-quando-ha-efeito.test.ts` verde).
- [ ] Implementar prompt pedindo JSON `{nota:0-10, comentario}`.
- [ ] Testes + tsc + `.changes/agente-do-sistema-v2.md` (capacidade_nova). Commit.
