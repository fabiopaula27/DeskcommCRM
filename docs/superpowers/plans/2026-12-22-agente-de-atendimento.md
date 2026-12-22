# Agente de atendimento (Fase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agente do sistema ganha o tipo "Atendimento", que avalia conversas paradas com nota por critério, evidências e falhas, mostradas na conversa, no lead e numa aba do agente.

**Architecture:** `system_agents.kind` + `evaluation_settings`; tabela `service_evaluations`. Um cron enfileira jobs `system_agent_turn` com `payload.modo = "avaliacao"`; o handler existente desvia para um executor novo (portas injetáveis, como `system-agent-turn.ts`). Lógica pura (nota, classificação, tempos, saneamento da saída) em `lib/avaliacao-atendimento/`.

**Tech Stack:** Next.js 16, TS, Zod, Vitest, Supabase admin client, AI SDK (`generateObject`/mesmo caminho de modelo do agente do sistema).

**Spec:** docs/superpowers/specs/2026-12-22-agente-de-atendimento-design.md

## Global Constraints
- Migration `supabase/migrations/20261222150000_9135_agente_de_atendimento.sql` com linha `-- manifest:` + bloco idempotente no fim de `supabase/baseline.sql` rotulado `-- ---- agente de atendimento (migration 9135) ----`. Nada no MANIFEST.md.
- `kind`: `'padrao' | 'atendimento'`, default `'padrao'`. Agentes existentes seguem iguais.
- Pesos padrão — Atendimento: comunicacao 15, agilidade 10, entendimento 15, resolucao 20, empatia 15, proatividade 10, conhecimento 5, organizacao 5, conflitos 3, encerramento 2. Comercial: oportunidade 15, qualificacao 15, apresentacao 15, argumentacao 15, objecoes 15, negociacao 10, fechamento 10, follow_up 5. Cada perfil ativo soma exatamente 100; peso 0 desliga.
- Classificação: ≥90 `excelente`, ≥80 `muito_bom`, ≥70 `bom`, ≥60 `precisa_melhorar`, <60 `critico`. Rótulos: Excelente, Muito bom, Bom, Precisa melhorar, Crítico.
- `avaliar_apos_horas` padrão 2 (1–72); `alerta_central` padrão true; `nota_minima_alerta` padrão 60 (0–100).
- Nota de critério da IA: 0–10. Nota do perfil = Σ(nota/10 × peso), 2 casas, calculada no servidor. Nota geral = média dos perfis aplicados.
- Máx. 200 mensagens por avaliação; cron lote máx. 50 jobs/rodada; a cada 10 min.
- O agente de atendimento NUNCA envia mensagem nem chama ferramenta de mutação. Aviso na Central: `agent_inbox_items` `kind: "other"`, `ref_kind: "lead"`, `severity: "warn"` (não mexer no CHECK de kind — Ruling: evita o bloco único de `agent_inbox_items_kind_check`).
- Admin client sempre filtra `organization_id`; Zod em toda entrada; `t()` + entrada `es` em `lib/i18n/dicionario.ts` para todo texto novo; sem `console.log`.
- Antes de concluir cada task com UI/rotas: `pnpm exec tsc --noEmit -p tsconfig.json` sem erro novo.

## Review Focus
- Conversa sem mensagem da equipe (só IA/cliente) → não avalia.
- IA devolve critério desconhecido, nota fora de 0–10 ou evidência com `mensagem_id` de outra conversa → descartado, nunca 500.
- Conversa já avaliada sem mensagem nova → não reavalia (cron idempotente entre rodadas).
- Migration não aplicada (coluna `kind` ausente) → tela e API do agente padrão continuam funcionando.
- Troca de pesos que não somam 100 → 400 na API e salvar bloqueado na tela.

---

### Task 1: Schema, config e API de configuração

**Files:**
- Create: `supabase/migrations/20261222150000_9135_agente_de_atendimento.sql`
- Modify: `supabase/baseline.sql` (apêndice), `lib/database.types.ts`
- Create: `lib/avaliacao-atendimento/config.ts`, `lib/avaliacao-atendimento/config.test.ts`
- Modify: `lib/agente-do-sistema/config.ts`, `lib/agente-do-sistema/api.ts`, `app/api/v1/ai/system-agents/route.ts`, `app/api/v1/ai/system-agents/[id]/route.ts`

**Interfaces — Produces:**
- `PERFIS = ["atendimento","comercial"] as const`; `CRITERIOS: Record<Perfil, readonly {chave:string; rotulo:string; peso:number}[]>` (valores das Global Constraints).
- `evaluationSettingsSchema` (Zod) → `ConfigDeAvaliacao = { perfis: Perfil[]; pesos: Record<Perfil, Record<string, number>>; avaliar_apos_horas: number; alerta_central: boolean; nota_minima_alerta: number }`; `.default({})` preenche padrões; refine: ≥1 perfil, cada perfil ativo soma 100, chaves desconhecidas rejeitadas.
- `normalizarConfigDeAvaliacao(raw: unknown): ConfigDeAvaliacao` (nunca lança; inválido → padrão).
- `systemAgentInputSchema` ganha `kind: z.enum(["padrao","atendimento"]).default("padrao")` e `evaluation_settings: evaluationSettingsSchema`.

SQL (migration e apêndice, idempotentes):
- `alter table system_agents add column if not exists kind text not null default 'padrao'`; constraint `system_agents_kind_check check (kind in ('padrao','atendimento'))` (drop if exists + add).
- `add column if not exists evaluation_settings jsonb not null default '{}'` + check objeto.
- recriar `system_agent_runs_outcome_check` incluindo `'avaliou'`.
- `create table if not exists public.service_evaluations` conforme spec §Dados (classificacao check nos 5 valores; status check `concluida|pendente|revisada`; jsonb checks de array em pontos/evidencias/falhas/recomendacoes); 3 índices; RLS enable + policy `tenant_isolation_service_evaluations_all` (padrão da casa com `fn_user_org_ids()`); `revoke update, delete, truncate on public.service_evaluations from anon, authenticated`.

- [ ] Step 1: teste `config.test.ts`: padrão tem perfis `["atendimento","comercial"]`, soma 100 cada, `avaliar_apos_horas` 2; pesos somando 95 → `safeParse` falha; perfis `[]` falha; `normalizarConfigDeAvaliacao("lixo")` devolve padrão.
- [ ] Step 2: rodar `pnpm vitest run lib/avaliacao-atendimento/config.test.ts` → FAIL.
- [ ] Step 3: implementar config, migration, apêndice, tipos; API POST/PATCH aceitam e gravam `kind` e `evaluation_settings`; SELECT inclui as colunas via `lerComFallbackDeColunas` (sem as colunas → agente tratado como `padrao`); PATCH com `evaluation_settings` e coluna ausente → 409 "Atualize o banco: rode a migration 9135 (agente de atendimento)."
- [ ] Step 4: teste verde + testes existentes de `lib/agente-do-sistema` e `app/api/v1/ai/system-agents` verdes; teste novo de rota: pesos inválidos → 400.
- [ ] Step 5: commit `feat(atendimento): schema e configuração do agente de atendimento`.

### Task 2: Lógica pura da avaliação

**Files:** Create `lib/avaliacao-atendimento/nota.ts`, `tempos.ts`, `saida.ts` + `.test.ts` de cada.

**Interfaces — Produces:**
- `classificar(nota: number): Classificacao` e `ROTULO_DA_CLASSIFICACAO`.
- `notaDoPerfil(notas: Record<string, number>, pesos: Record<string, number>): number` (critério ausente conta 0; peso 0 ignorado).
- `saidaDaIaSchema` (Zod): `{ tipo_atendimento: string; perfis: {perfil: Perfil; notas: Record<string, number>}[]; pontos_positivos: string[]; pontos_negativos: string[]; evidencias: {mensagem_id: string; trecho: string; criterio: string; natureza: "fato"|"interpretacao"}[]; falhas: {tipo: string; descricao: string; mensagem_id?: string}[]; recomendacoes: string[]; confianca: number }`.
- `sanearSaida(saida, idsDaConversa: Set<string>, config: ConfigDeAvaliacao): AvaliacaoCalculada` — descarta perfil não ativo, critério desconhecido, clampa nota em 0–10, descarta evidência/falha com id fora do set, limita listas a 10 itens e textos a 500 chars; calcula `notas_por_perfil`, `nota_geral`, `classificacao`; `confianca` clamp 0–1.
- `MensagemAvaliada = { id: string; autor: "cliente"|"equipe"|"ia"; user_id: string|null; criado_em: string }`.
- `calcularTempos(msgs: MensagemAvaliada[]): { primeira_resposta_s: number|null; media_resposta_s: number|null; maior_espera_s: number|null; mensagens_cliente: number; mensagens_equipe: number }` — espera = do 1º cliente após uma resposta até a próxima resposta da equipe/IA.
- `funcionarioAvaliado(msgs): string|null` — user_id com mais mensagens `equipe`; empate → o mais recente.
- `temEquipeECliente(msgs): boolean`.

- [ ] Step 1: testes: `classificar(90)="excelente"`, `89.99="muito_bom"`, `59.99="critico"`; `notaDoPerfil({comunicacao:10,resolucao:5},{comunicacao:15,resolucao:20,agilidade:0})=25`; saneamento descarta evidência com id alheio e critério `inventado`, nota 14 vira 10; tempos de sequência fixa (cliente 10:00, equipe 10:05, cliente 10:10, equipe 10:30 → primeira 300, média 750, maior 1200); `temEquipeECliente` falso só com IA.
- [ ] Step 2: FAIL. Step 3: implementar. Step 4: `pnpm vitest run lib/avaliacao-atendimento` verde. Step 5: commit `feat(atendimento): nota, tempos e saneamento da avaliação`.

### Task 3: Executor da avaliação no worker

**Files:** Create `lib/avaliacao-atendimento/executar.ts` + `.test.ts`; Modify o handler de `system_agent_turn` (o que `createSystemAgentTurnHandler` usa) para desviar quando `payload.modo === "avaliacao"`; portas reais em arquivo ao lado das portas do turno existente.

**Interfaces:**
- Consumes: Task 1 config, Task 2 funções; resolver de modelo/credencial já usado pelo agente do sistema (`resolverModelo`), `registrar` de `system_agent_runs`.
- Produces: `executarAvaliacao(portas: PortasDaAvaliacao, job: {id: string; organization_id: string; payload: {system_agent_id: string; conversation_id: string; modo: "avaliacao"}}): Promise<"avaliou"|"pulado:desligado"|"pulado:limite_diario"|"nada_a_fazer"|"erro">`.
- `PortasDaAvaliacao`: `agente`, `execucoesDesde`, `mensagens(orgId, conversationId, 200) → (MensagemAvaliada & {texto: string; autor_nome: string})[]`, `leadDaConversa(orgId, conversationId, pipelineIds) → {lead_id, contact_id}|null`, `jaAvaliada(orgId, conversationId, ultimaMensagemEm) → boolean`, `modelo({system, prompt, schema}) → {objeto, inputTokens, outputTokens, costCents}`, `gravar(avaliacao) → id`, `aviso(orgId, leadId, titulo, corpo)`, `registrar(run)`.

Regras: agente inexistente/desligado/`kind≠atendimento` → `pulado:desligado`; limite diário (mesma conta do turno) → `pulado:limite_diario`; sem lead nos funis, sem equipe+cliente ou já avaliada → `nada_a_fazer` (sem chamar IA). Prompt: papel de auditor, separar fato de interpretação, nunca inventar, critérios com rótulo e peso, tempos calculados, transcrição `[id] HH:MM Autor: texto`, instruções extras do dono. Grava com `ultima_mensagem_em`, `modelo`, `user_id`, `tempos`. Aviso quando `alerta_central` e (`falhas.length>0` ou `nota_geral < nota_minima_alerta`), título `Atendimento com nota {nota} ({rótulo})`. Run outcome `avaliou` com tokens/custo. Exceção do modelo → `erro` registrado, sem gravar avaliação.

- [ ] Step 1: testes com portas falsas: (a) caminho feliz grava 1 avaliação com nota calculada pelo servidor e registra `avaliou`; (b) só IA respondeu → `nada_a_fazer`, `modelo` não chamado; (c) já avaliada → `nada_a_fazer`; (d) nota 40 → `aviso` chamado 1×; `alerta_central:false` → 0×; (e) agente `padrao` → `pulado:desligado`; (f) modelo lança → `erro`, `gravar` não chamado.
- [ ] Step 2: FAIL. Step 3: implementar + desvio no handler (sem tocar o caminho padrão; teste existente do handler segue verde). Step 4: verde + tsc. Step 5: commit `feat(atendimento): executor da avaliação`.

### Task 4: Cron que encontra conversas paradas

**Files:** Create `app/api/v1/cron/avaliar-atendimento/route.ts` + `route.test.ts`; Modify `docker-compose.prod.yml` (scheduler, a cada 10 min, mesmo padrão do `lead-sem-resposta`), `scripts/dev-crons.ts`.

**Interfaces:** Produces `selecionarCandidatas(admin, agora: Date): Promise<{organization_id; system_agent_id; conversation_id}[]>` exportada para teste.

Regras: agentes `kind='atendimento' and enabled`; conversas `is_group=false` com lead ativo nos `pipeline_ids`, `last_message_at < agora - avaliar_apos_horas`, `last_message_at > agora - 7 dias`, sem `service_evaluations` com `ultima_mensagem_em >= last_message_at`, e sem job `system_agent_turn` pendente com mesmo agente+conversa+modo; máx. 50 por rodada no total. Enfileira `kind:"system_agent_turn"`, payload `{system_agent_id, conversation_id, message_id:"avaliacao", modo:"avaliacao"}`. Auth de cron igual aos irmãos. Audita só quando enfileirou ≥1 (cerca `tests/unit/cron-audita-so-quando-ha-efeito.test.ts` deve seguir verde).

- [ ] Step 1: teste de rota: sem candidatas → 200 `{enfileirados:0}` sem audit; 2 candidatas → 2 inserts em `job_queue` e 1 audit. Step 2: FAIL. Step 3: implementar. Step 4: verde + cercas de cron (`pnpm vitest run tests/unit/cron-audita-so-quando-ha-efeito.test.ts`). Step 5: commit `feat(atendimento): cron avaliar-atendimento`.

### Task 5: API de leitura das avaliações

**Files:** Create `app/api/v1/service-evaluations/route.ts`, `app/api/v1/service-evaluations/[id]/route.ts` + testes; `lib/avaliacao-atendimento/consulta.ts`.

**Interfaces:** `GET /api/v1/service-evaluations?conversation_id=&lead_id=&system_agent_id=&from=&to=&limit=` (viewer+, `ok({data, meta})`, ordem `created_at desc`, limit padrão 50 máx 200, Zod nos params, ao menos um filtro de escopo ou período); item inclui `user_nome` e `contato_nome`. `GET /[id]` devolve a avaliação completa. Sempre filtra `organization_id` da sessão. Tipo `AvaliacaoDoAtendimento` exportado de `consulta.ts`.

- [ ] Step 1: testes: org B não vê avaliação da org A (404 no detalhe, lista vazia); `limit=500` → 400. Step 2: FAIL. Step 3: implementar. Step 4: verde. Step 5: commit `feat(atendimento): API das avaliações`.

### Task 6: Formulário do agente — Padrão / Atendimento

**Files:** Modify `app/app/ai/system-agents/_form.tsx`, `app/app/ai/system-agents/[id]/page.tsx` (e página de novo, se separada); Create `app/app/ai/system-agents/_components/ConfigDeAvaliacao.tsx` + teste.

Regras: seletor segmentado no topo "Tipo de agente": **Agente padrão** / **Agente de atendimento** (um só). Atendimento esconde Permissões e Foto/Documento e mostra: perfis (checkbox), tabela de critérios por perfil com input numérico de peso e soma "Total: N/100" (vermelho ≠100), "Avaliar depois de [N] horas sem mensagem nova", "Avisar na Central quando houver falha grave ou nota abaixo de [N]". Salvar desabilitado com soma ≠100 ou sem perfil. Trocar tipo num agente já salvo → `confirm` "Mudar o tipo muda o que este agente faz. Continuar?". Padrão inalterado.

- [ ] Step 1: teste RTL: escolher "Agente de atendimento" esconde "Mover etapa" e mostra "Comunicação"; mudar peso de Resolução para 10 mostra "Total: 90/100" e desabilita Salvar. Step 2: FAIL. Step 3: implementar (+ dicionário es). Step 4: verde + tsc. Step 5: commit `feat(atendimento): tipo de agente no formulário`.

### Task 7: Onde a avaliação aparece

**Files:** Create `components/avaliacao-atendimento/CartaoDaAvaliacao.tsx`, `DetalheDaAvaliacao.tsx`, `ListaDeAvaliacoes.tsx` + testes; Modify `app/app/ai/system-agents/[id]/page.tsx` (aba "Avaliações", só quando `kind=atendimento`), o painel lateral da conversa em `app/app/inbox/[id]` e `app/app/leads/[id]/page.tsx` (cartão "Avaliação do atendimento").

Regras: cartão busca a última avaliação via API (por `conversation_id` na inbox, `lead_id` no lead); sem avaliação → não renderiza nada. Mostra nota grande, rótulo da classificação colorido (verde ≥80, amarelo 60–79, vermelho <60), barra por critério (nota/10), falhas em lista, botão "Ver detalhes" abre `DetalheDaAvaliacao` (dialog) com tempos, pontos +/−, recomendações, confiança em %, evidências com trecho e critério; na inbox clicar numa evidência rola até `[data-message-id="<id>"]` se existir. Lista da aba: data, funcionário, contato, nota, classificação, filtro de período (7/30/90 dias), clique abre detalhe.

- [ ] Step 1: testes RTL: cartão com nota 72 mostra "Bom" e "72"; sem dados não renderiza; detalhe lista evidência com trecho. Step 2: FAIL. Step 3: implementar (+ es). Step 4: verde + tsc. Step 5: commit `feat(atendimento): avaliação na conversa, no lead e no agente`.

### Task 8: Fechamento

**Files:** Create `.changes/agente-de-atendimento.md` (`capacidade_nova`); Modify `docs/architecture/` mapa do agente do sistema (peça `service_evaluations` com arestas cron→job→executor→tabela→telas), `docs/current-state.md` (linha curta).

- [ ] Step 1: `pnpm release:conferir` e `pnpm vitest run tests/unit/manifest-x-migrations.test.ts tests/unit/navegacao-completude.test.ts` sem falha nova. Step 2: commit `docs(atendimento): fragmento e mapa`.
