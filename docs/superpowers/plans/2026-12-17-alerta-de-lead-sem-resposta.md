# Alerta de lead sem resposta Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Avisar no WhatsApp o atendente responsável quando o lead fica sem resposta além do prazo, e opcionalmente deixar a IA responder o lead uma vez sem tirar a conversa do atendente.

**Architecture:** Configuração em `settings.routing`; regra pura em `lib/escalacao/lead-sem-resposta.ts`; cron `lead-sem-resposta` (scheduler, 5 em 5 min) que reivindica a espera em `conversations.metadata`, envia o alerta pelo caminho do aviso ao atendente e enfileira um `inbound_turn` com o sinalizador `resposta_unica_de_cobertura`, que o motor honra furando só o portão de handoff e com ferramentas por lista de permitidas.

**Tech Stack:** Next.js 16 route handlers, Supabase admin client, worker do agent-engine, Zod, Vitest, React 19.

**Spec:** `docs/superpowers/specs/2026-12-17-alerta-de-lead-sem-resposta-design.md`

## Global Constraints

- Sem migration nova (só `settings.routing` e `conversations.metadata`).
- Admin client sempre filtra `organization_id`; nada de telefone em audit/log.
- Cron audita só quando houve efeito (`tests/unit/cron-audita-so-quando-ha-efeito.test.ts`).
- Sem `console.log`; textos novos com entrada em espanhol em `lib/i18n/dicionario.ts`.
- `pnpm lint:channels` sem violação nova (nada de nome de provider fora de `lib/channels/`).
- Antes de push: `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` exit 0.
- Edição por Python no Windows com `io.open(..., newline='')`.

## Review Focus

1. Cron rodando a cada 5 min sobre a mesma espera — nunca dois alertas nem duas respostas.
2. Lead manda 3 mensagens seguidas — prazo conta da primeira; nenhuma reinicia o relógio.
3. Prazo vence às 23h — alerta e resposta esperam a janela abrir, sem perder a espera.
4. Resposta única com o agente tentando mover etapa/atribuir/handoff — ferramenta não disponível.
5. Depois da resposta única, a conversa continua com o mesmo responsável e com o bot silenciado.

---

### Task 1: Configuração e regra pura

**Files:**
- Modify: `lib/schemas/routing.ts` (+ teste existente)
- Create: `lib/escalacao/lead-sem-resposta.ts`, `lib/escalacao/lead-sem-resposta.test.ts`

**Interfaces:**
- Produces (schema): `lead_sem_resposta_enabled: boolean` (default false), `lead_sem_resposta_minutes: number` int 5..1440 (default 30), `lead_sem_resposta_template: string | null` (máx 1000), `lead_sem_resposta_ia_responde: boolean` (default false) — nos DOIS schemas de `routing.ts` (leitura e gravação), seguindo o padrão de `handoff_return_after_minutes`.
- Produces: `avaliarEspera(input: { conversa: { status: string; is_group: boolean; archived: boolean; contato_bloqueado: boolean; responsavel_user_id: string | null; marca: MarcaDaEspera | null }; mensagens: { id: string; direcao: "in" | "out"; criada_em: string }[]; agora: Date; prazoMin: number }): { tipo: "fora" } | { tipo: "aguardando" } | { tipo: "vencida"; ancoraId: string; precisaAlerta: boolean; precisaResposta: boolean }`.
- Produces: `type MarcaDaEspera = { mensagem_id: string; alertado_em?: string; ia_respondeu_em?: string; tentativas_alerta?: number; tentativas_resposta?: number }`.
- Produces: `renderAlerta(template: string | null, vars: { atendente: string; cliente: string; minutos: number; link: string }): string` — texto padrão: "Olá, {atendente}! {cliente} está esperando resposta há {minutos} min: {link}".

- [ ] **Step 1: Testes (falham):** fora quando sem responsável, fechada, grupo, arquivada, bloqueado; âncora = primeira `in` depois da última `out` (3 `in` seguidas → âncora é a primeira); última mensagem `out` → fora; antes do prazo → aguardando; vencida com marca da MESMA âncora e `alertado_em` → `precisaAlerta:false`; marca de âncora antiga → as duas precisam; `tentativas_* >= 3` → não precisa mais; `renderAlerta` com e sem template; schema recusa 4 e 1441 minutos.
- [ ] **Step 2: Rodar** `pnpm vitest run lib/escalacao/lead-sem-resposta.test.ts lib/schemas` — Expected: FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(atendimento): regra e configuracao do lead sem resposta`.

### Task 2: Resposta única no motor

**Files:**
- Modify: `lib/agent-engine/queue/queue.ts` (payload do `inbound_turn` aceita `resposta_unica_de_cobertura?: boolean`)
- Modify: `lib/agent-engine/agent/inbound-turn.ts` (portão de handoff ~linha 2442 e montagem das ferramentas)
- Create: `lib/agent-engine/agent/resposta-unica.ts` + teste; teste de cerca em `tests/unit/resposta-unica-nao-muda-crm.test.ts`

**Interfaces:**
- Produces: `FERRAMENTAS_DA_RESPOSTA_UNICA: readonly string[]` — só envio da resposta e consultas (nomes exatos tirados de `AGENT_TOOL_DEFS` e do catálogo: o envio nativo e a busca na base de conhecimento/leitura de contato e lead; o construtor lista no relatório).
- Produces: `filtrarParaRespostaUnica<T extends { name: string }>(tools: T[]): T[]`.
- Produces: comportamento — com `resposta_unica_de_cobertura: true`: `isLeadInHandoff` não interrompe o turno; ferramentas passam por `filtrarParaRespostaUnica`; o operador NÃO é enfileirado; follow-ups não são armados; `bot_silenced_until`, responsável e `assignee_kind` não são escritos. Os demais portões (allowlist `ai_gate`, STOP, janela, canal ativo) continuam.

- [ ] **Step 1: Testes (falham):** `filtrarParaRespostaUnica` remove mover etapa/atribuir/handoff/casos/agenda e mantém só a lista; cerca lê `inbound-turn.ts` e afirma que o desvio do portão de handoff está condicionado ao sinalizador e que o filtro é aplicado sob ele; teste do turno (padrão dos testes existentes de `inbound-turn`) — lead em handoff + sinalizador → turno roda e só a ferramenta de envio é oferecida; sem sinalizador → turno pulado como hoje.
- [ ] **Step 2: Rodar** — Expected: FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** os testes novos + `pnpm vitest run lib/agent-engine` (redirecionar para arquivo e ler o rodapé) — Expected: PASS, sem falhas novas.
- [ ] **Step 5: Commit** `feat(agente): resposta unica de cobertura sem mudar o CRM`.

### Task 3: Cron `lead-sem-resposta`

**Files:**
- Create: `app/api/v1/cron/lead-sem-resposta/route.ts` + teste
- Create: `lib/escalacao/lead-sem-resposta.handler.ts` (efeitos) + teste
- Modify: `docker/scheduler/entrypoint.sh` (linha `*/5 * * * *|60|api/v1/cron/lead-sem-resposta`), `scripts/dev-crons.ts` se listar os irmãos, `lib/audit/actions.ts`

**Interfaces:**
- Consumes: `avaliarEspera`, `renderAlerta` (Task 1); `inbound_turn` com `resposta_unica_de_cobertura` (Task 2).
- Produces: `processarLeadSemResposta(admin, { orgId: string; agora: Date }): Promise<{ alertas: number; respostas: number; adiados: number }>`.
- Comportamento por conversa vencida:
  1. reivindica com update condicional em `conversations.metadata.lead_sem_resposta` (mesma âncora, campo ainda vazio);
  2. **alerta:** número `user_organizations.whatsapp_e164` do responsável + conexão `config_aviso_de_agendamento.channel_session_id`; fora da janela do canal → não envia, libera a reivindicação (adiado); envia pelo mesmo caminho do aviso ao atendente (`lib/agenda/aviso-ao-atendente.ts` — reaproveitar a função de envio, não copiar); sucesso grava `alertado_em`; falha incrementa `tentativas_alerta`;
  3. **resposta (opção ligada):** se há agente publicado no canal da conversa, enfileira `inbound_turn` com `resposta_unica_de_cobertura: true` e grava `ia_respondeu_em`; sem agente → registra motivo e `tentativas_resposta = 3`;
  4. atividade no lead (`crm_lead_activities`, tipo pela constante compartilhada existente para nota de sistema) e audit `routing.lead_sem_resposta` com contagens, só quando houve efeito.
- Produces: motivo do último não-envio legível pela tela: `settings.routing.lead_sem_resposta_ultimo_motivo` (`sem_numero_do_atendente` | `sem_conexao_de_aviso` | `sem_agente_publicado`).

- [ ] **Step 1: Testes (falham):** rota exige o segredo de cron como os irmãos; org com bloco desligado não é varrida; reivindicação dupla na mesma rodada → um só envio; fora da janela → `adiados` e marca liberada; sem número → motivo `sem_numero_do_atendente` e a resposta da IA ainda sai; audit só com efeito; cerca `cron-audita-so-quando-ha-efeito` verde.
- [ ] **Step 2: Rodar** — Expected: FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** testes novos + `pnpm vitest run tests/unit/cron-audita-so-quando-ha-efeito.test.ts` + `pnpm lint:channels` — Expected: PASS, sem violação nova.
- [ ] **Step 5: Commit** `feat(atendimento): cron do lead sem resposta`.

### Task 4: Tela

**Files:**
- Modify: `app/app/settings/atendimento/_form.tsx` (+ `_form.test.tsx`), rota `app/api/v1/settings/routing/route.ts` se precisar expor o motivo, `lib/i18n/dicionario.ts`

- [ ] **Step 1: Testes (falham):** bloco "Lead sem resposta" com liga/desliga, prazo (5–1440), mensagem com os marcadores listados, opção "A IA responde o lead uma vez quando o prazo passar"; salvar envia as 4 chaves; com motivo gravado mostra "Último alerta não enviado: …" em texto legível (ex.: "o atendente não tem WhatsApp cadastrado em Equipe › Atendimento").
- [ ] **Step 2: Rodar** — Expected: FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar** testes da tela e da rota — Expected: PASS.
- [ ] **Step 5: Commit** `feat(atendimento): bloco lead sem resposta na tela`.

### Task 5: Verificação final

- [ ] `pnpm vitest run lib/escalacao lib/schemas lib/agent-engine app/api/v1/cron/lead-sem-resposta app/app/settings/atendimento tests/unit/cron-audita-so-quando-ha-efeito.test.ts tests/unit/resposta-unica-nao-muda-crm.test.ts` — Expected: PASS (falhas pré-existentes nomeadas no relatório).
- [ ] eslint nos arquivos tocados, `pnpm lint:channels`, tsc do build — Expected: 0.
- [ ] Fragmento `.changes/lead-sem-resposta.md` (`capacidade_nova`, `adicionado`).
