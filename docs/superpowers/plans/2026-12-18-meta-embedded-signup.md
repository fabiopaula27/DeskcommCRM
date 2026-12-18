# Embedded Signup da Meta (com coexistência) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trocar o formulário manual de Conexões › API Oficial (Meta) por um botão que abre a janela oficial da Meta (Embedded Signup, número novo ou coexistência) e conclui a conexão no servidor.

**Architecture:** O browser carrega o Facebook JS SDK e chama `FB.login` com o `config_id` da instalação; o evento `WA_EMBEDDED_SIGNUP` entrega `phone_number_id`/`waba_id` e o `FB.login` entrega `code`. Uma rota nova troca o `code` por token no servidor e reusa o miolo da conexão manual (extraído para `lib/channels/meta/conectar.ts`), registrando o número na Cloud API quando é número novo. App ID e config_id moram em `platform_meta_app` (Admin), com piso no `.env`.

**Tech Stack:** Next.js 16 App Router, React 19, Supabase (admin client + RPCs de cifra), Zod, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-meta-embedded-signup-design.md`

## Global Constraints

- Organização vem de `requireRole("admin", …)`, nunca do corpo; papel mínimo `admin` (igual à rota atual).
- Toda mutação: `requireSupportWrite()` antes do efeito + `audit()` (`lib/audit/index.ts`) + `ok()/fail()`.
- Token, PIN e `code` nunca em log, resposta ou query string; cifrar com `encryptWebhookSecret` (`lib/webhooks/secrets.ts`); sem cifra disponível → recusar (422), nunca gravar em claro.
- Toda chamada à Graph via `graphBaseUrl()` + `graphVersion()`.
- Schema: migration nova `supabase/migrations/<timestamp>_<NNNN>_meta_embedded_signup.sql` com `-- manifest:` + apêndice idempotente no `supabase/baseline.sql`; `NNNN` tirado de `pnpm checar:colisao-de-migration` (atenção: a branch do canal Evolution reserva a 0704). Funções novas, se houver: `revoke … from public, anon`.
- Env novas em `.env.example` + `lib/env.ts`: `META_EMBEDDED_SIGNUP_CONFIG_ID` (opcional). `META_APP_ID` já existe no `.env.example`; garantir no `lib/env.ts`.
- Leitura de config nunca lança (molde de `lib/channels/meta/app.ts`).
- Textos em pt-BR via `traduzir`/padrão do arquivo vizinho; sem `console.log`.
- Fragmento em `.changes/` com efeito `capacidade_nova` (o operador precisa preencher App ID e config_id no Admin).

## Review Focus

1. Instalação sem App ID/config_id: a aba não pode mostrar botão quebrado — mostra aviso (e link para `/admin/meta` se platform admin). Teste na Task 6.
2. Usuário fecha a janela sem terminar (`event: CANCEL`) ou o `FB.login` volta sem `code`: nenhuma chamada ao servidor, mensagem "Conexão cancelada". Teste na Task 6.
3. `code` inválido/expirado (Graph 400 na troca): 422 com motivo legível, **nada gravado**. Teste na Task 5.
4. `/register` falha (ex.: PIN já definido, número ainda no app): conexão gravada, desfecho do registro gravado e exibido com "tentar de novo"; retry idempotente. Teste na Task 5.
5. Mesmo `phone_number_id` já conectado em outra organização: 409 com mensagem clara (índice único da 0165), sem tocar na outra org. Teste na Task 5.

---

### Task 1: Schema — config da janela na instalação e desfecho do registro na sessão

**Files:**
- Create: `supabase/migrations/<timestamp>_<NNNN>_meta_embedded_signup.sql`
- Modify: `supabase/baseline.sql` (apêndice `-- ---- meta embedded signup (migration NNNN) ----`)
- Modify: `lib/database.types.ts` (regenerar ou acrescentar as colunas à mão)
- Test: `tests/invariants/meta-embedded-signup-schema.test.ts`

**Interfaces:**
- Produces: `platform_meta_app.app_id text null`, `platform_meta_app.embedded_signup_config_id text null`; `channel_sessions.meta_register_pin_encrypted text null`, `channel_sessions.meta_register_erro text null`, `channel_sessions.meta_register_em timestamptz null`, `channel_sessions.meta_onboarding_modo text null check (meta_onboarding_modo in ('novo','coexistencia'))`.

- [ ] **Step 1:** Rodar `pnpm checar:colisao-de-migration` com um arquivo provisório para fixar `NNNN`.
- [ ] **Step 2: Teste do invariante** — `it("platform_meta_app e channel_sessions têm as colunas do embedded signup")` consultando `information_schema.columns` pelas 6 colunas acima; `it("baseline reaplicado não duplica nem quebra")` (o harness de `scripts/test-db.sh` já faz install+update — basta o teste existir).
- [ ] **Step 3:** `pnpm test:db tests/invariants/meta-embedded-signup-schema.test.ts` → FAIL (colunas ausentes).
- [ ] **Step 4:** Escrever a migration (`add column if not exists`, sem BEGIN/COMMIT) e o mesmo bloco no apêndice do baseline. Cabeçalho: `-- manifest: colunas do Embedded Signup da Meta (app_id/config_id da instalação; PIN e desfecho do /register por sessão)`.
- [ ] **Step 5:** `pnpm test:db tests/invariants/meta-embedded-signup-schema.test.ts` → PASS; `pnpm vitest run tests/unit/manifest-x-migrations.test.ts` → PASS.
- [ ] **Step 6: Commit** `feat(meta): schema do embedded signup`.

### Task 2: Config da janela — leitura (banco > .env) e Admin

**Files:**
- Create: `lib/channels/meta/cadastro-incorporado.ts`
- Modify: `app/actions/settings/updateMetaApp.ts` (aceitar `app_id`, `embedded_signup_config_id`)
- Modify: `app/admin/(protected)/meta/_form.tsx`, `app/admin/(protected)/meta/page.tsx` (novo cartão "Conexão pela janela da Meta")
- Modify: `.env.example`, `lib/env.ts`
- Test: `lib/channels/meta/cadastro-incorporado.test.ts`, `tests/unit/app-da-meta-save-exige-o-segredo.test.ts` (acrescentar casos)

**Interfaces:**
- Produces: `export interface CadastroIncorporadoEmVigor { readonly appId: string | null; readonly configId: string | null }`; `export function cadastroIncorporadoDoAmbiente(source?: Record<string,string|undefined>): CadastroIncorporadoEmVigor`; `export async function cadastroIncorporado(): Promise<CadastroIncorporadoEmVigor>` (nunca lança; memo invalidado por `invalidarAppDaMeta()` — reusar o mesmo memo/geração ou um paralelo invalidado pela mesma função).

- [ ] **Step 1: Testes** — `cadastroIncorporadoDoAmbiente({META_APP_ID:" 123 ", META_EMBEDDED_SIGNUP_CONFIG_ID:"456"})` → `{appId:"123", configId:"456"}`; vazio → nulls; `cadastroIncorporado()` com linha do banco `{app_id:"9", embedded_signup_config_id:"8"}` e env diferente → banco vence; banco com `42P01` → env; só um dos dois no banco → cada campo cai para o env individualmente (são públicos e independentes — diferente do par segredo/token). Na action: `app_id` precisa casar `/^\d{5,25}$/`, `embedded_signup_config_id` idem; vazio = manter; salvar config **não** exige reenviar `app_secret`.
- [ ] **Step 2:** `pnpm vitest run lib/channels/meta/cadastro-incorporado.test.ts tests/unit/app-da-meta-save-exige-o-segredo.test.ts` → FAIL.
- [ ] **Step 3:** Implementar leitura, ampliar schema da action (gravar em claro — não são segredos; audit já existente da action cobre), cartão no Admin com dois campos e texto de ajuda: onde achar o App ID (topo do painel do app), o config_id (WhatsApp › Configurador de cadastro incorporado, criar com coexistência habilitada) e "libere o domínio `<NEXT_PUBLIC_APP_URL>` em Login do Facebook para Empresas › Configurações".
- [ ] **Step 4:** Testes → PASS; `pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(meta): config do cadastro incorporado no admin`.

### Task 3: Graph — trocar `code` por token e registrar número

**Files:**
- Create: `lib/channels/meta/cadastro-incorporado-graph.ts`
- Test: `lib/channels/meta/cadastro-incorporado-graph.test.ts`

**Interfaces:**
- Consumes: `appDaMeta()` (appSecret), `cadastroIncorporado()` (appId), `graphBaseUrl()`, `graphVersion()`.
- Produces:
  - `export async function trocarCodePorToken(code: string): Promise<{ ok: true; token: string } | { ok: false; motivo: string }>` — `GET {base}/{versão}/oauth/access_token?client_id=&client_secret=&code=` (query aqui é servidor→Meta, exigência da Graph; nunca logar a URL). Sem appId/appSecret → `{ok:false, motivo:"App da Meta não configurado nesta instalação"}`.
  - `export async function registrarNumeroNaCloudApi(input: { phoneNumberId: string; token: string; pin: string }): Promise<{ ok: true } | { ok: false; motivo: string }>` — `POST {base}/{versão}/{id}/register` body `{messaging_product:"whatsapp", pin}`.
  - `export function gerarPin(): string` — 6 dígitos via `crypto.randomInt`.

- [ ] **Step 1: Testes** com `fetch` mockado: troca OK devolve `access_token`; Graph 400 `{error:{message:"Invalid verification code format."}}` → `ok:false` com essa mensagem; sem appSecret → não chama fetch; `register` 200 → ok; 400 → motivo; `gerarPin()` casa `/^\d{6}$/`; nenhum teste vê o token/código em `logger` (spy).
- [ ] **Step 2:** `pnpm vitest run lib/channels/meta/cadastro-incorporado-graph.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(meta): troca de code e register na Graph`.

### Task 4: Extrair o miolo da conexão oficial

**Files:**
- Create: `lib/channels/meta/conectar.ts`
- Modify: `app/api/v1/channels/official/route.ts` (POST passa a chamar `conectarCanalOficial`)
- Test: testes existentes de `app/api/v1/channels/official` e `tests/unit/canal-oficial-*.test.ts` seguem verdes (refactor puro)

**Interfaces:**
- Produces: `export async function conectarCanalOficial(input: { orgId: string; userId: string; requestId: string; idioma: string | null; phoneNumberId: string; wabaId: string; token: string; base: string; extras?: Partial<{ meta_onboarding_modo: "novo" | "coexistencia" }> }): Promise<{ ok: true; channelSessionId: string; tokenCifrado: string; displayName: string; phoneNumber: string | null; webhook: DesfechoDoWebhookDaSessao | null } | { ok: false; status: 409 | 422 | 500; code: string; message: string; details?: unknown }>` — exatamente o corpo atual do POST da validação até o registro do webhook, incluindo `reactivateChannelSession`, `traduzirLimiteDoPlano` e o tratamento de violação do índice único da 0165 (`23505` → 409 `phone_number_in_use`, "Este número já está conectado em outra empresa desta instalação").

- [ ] **Step 1: Teste novo** em `lib/channels/meta/conectar.test.ts`: insert com erro `{code:"23505"}` → `{ok:false,status:409,code:"phone_number_in_use"}`.
- [ ] **Step 2:** FAIL → extrair → `pnpm vitest run app/api/v1/channels/official lib/channels/meta tests/unit/canal-oficial` → PASS.
- [ ] **Step 3: Commit** `refactor(meta): miolo da conexão oficial reutilizável`.

### Task 5: Rotas do Embedded Signup

**Files:**
- Create: `app/api/v1/channels/official/embedded-signup/route.ts` (POST conectar)
- Create: `app/api/v1/channels/official/register/route.ts` (POST tentar de novo o `/register`)
- Create: `app/api/v1/channels/official/pin/route.ts` (POST revelar PIN)
- Modify: `app/api/v1/channels/official/route.ts` (GET passa a devolver `cadastroIncorporado: { appId, configId } | null` e `registro: { modo, erro, em, temPin }`)
- Test: `app/api/v1/channels/official/embedded-signup/route.test.ts`, `…/register/route.test.ts`, `…/pin/route.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces (contrato HTTP, usado pela Task 6):
  - `POST /api/v1/channels/official/embedded-signup` body Zod `{ code: string(min 10,max 2000), phone_number_id: /^\d+$/, waba_id: /^\d+$/, modo: "novo" | "coexistencia" }` → `ok({ connected: true, displayName, phoneNumber, webhookRegistro, registro: { registrado: boolean, erro: string|null } })`.
  - `POST …/register` sem corpo → `ok({ registrado, erro })` (usa PIN já guardado; gera e guarda se não houver).
  - `POST …/pin` sem corpo → `ok({ pin })`, audit `channel.meta_pin_revealed`.
  - Audit: `channel.meta_embedded_signup_connected` (metadata `{ modo, phone_number_id }`), `channel.meta_register_retried`.
  - Rate limit: mesmo helper usado nas rotas de canal (buscar `rateLimit` em `app/api/v1/channels`), 10/min por org na rota de conectar.

- [ ] **Step 1: Testes** (mocks no padrão de `app/api/v1/channels/graph-partner/route.test.ts`): sem `admin` → 403; `requireSupportWrite` nega → nada chamado; `code` ruim → 422 e **nenhum** insert/update; `modo:"coexistencia"` → `registrarNumeroNaCloudApi` não chamado, `meta_register_pin_encrypted` não gravado; `modo:"novo"` + register 200 → PIN cifrado gravado, `meta_register_erro` null; register 400 → resposta `connected:true` com `registro.erro` preenchido e desfecho gravado; conectar devolve 409 `phone_number_in_use` quando `conectarCanalOficial` devolve isso; resposta nunca contém token/PIN (asserção sobre `JSON.stringify(body)`); retry idempotente (duas chamadas = mesmo PIN); `pin` sem PIN guardado → 404 `not_found`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implementar. Ordem na rota de conectar: support → role → Zod → rate limit → `trocarCodePorToken` → `conectarCanalOficial({…, extras:{meta_onboarding_modo: modo}})` → se `novo`: gerar/guardar PIN cifrado e `registrarNumeroNaCloudApi`, gravar `meta_register_erro/em` → audit → ok.
- [ ] **Step 4:** PASS; `pnpm vitest run tests/unit/suporte-cobertura-de-efeitos.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(meta): rotas do embedded signup`.

### Task 6: Tela — botão da janela da Meta no lugar do formulário

**Files:**
- Create: `components/connections/meta/facebook-sdk.ts` (carrega `https://connect.facebook.net/pt_BR/sdk.js` uma vez; `FB.init({ appId, autoLogAppEvents: true, xfbml: false, version: graphVersion })`)
- Create: `components/connections/meta/BotaoConectarComMeta.tsx`
- Modify: `components/connections/CanalOficialClient.tsx` (remove `form`/`enviar`; mantém o estado de conectado, webhook e "tentar de novo"; acrescenta bloco do registro com "tentar de novo" e "ver PIN")
- Test: `tests/unit/canal-oficial-botao-da-meta.test.tsx`

**Interfaces:**
- Consumes: contrato HTTP da Task 5 e `cadastroIncorporado` do GET.
- Produces: `export function BotaoConectarComMeta(props: { appId: string; configId: string; onConectado: () => void }): JSX.Element`.
- Comportamento: listener `message` aceita só `origin` terminando em `facebook.com`, `type === "WA_EMBEDDED_SIGNUP"`; `event` `FINISH` (número novo) → `modo:"novo"`, `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` → `modo:"coexistencia"`, `CANCEL`/`ERROR` → mensagem e nada enviado. `FB.login(cb, { config_id, response_type: "code", override_default_response_type: true, extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" } })`. Só envia ao servidor com `code` **e** ids em mãos.

- [ ] **Step 1: Testes** (RTL, `window.FB` falso): GET com `cadastroIncorporado:null` → texto "O administrador da instalação ainda não configurou a conexão com a Meta" e nenhum botão; com config → botão "Conectar com a Meta" e **nenhum** campo de token na tela; mensagem `CANCEL` → "Conexão cancelada" e `fetch` não chamado para `embedded-signup`; `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` + `code` → POST com `modo:"coexistencia"`; mensagem de origem `https://evil.example` ignorada.
- [ ] **Step 2:** FAIL → implementar → PASS; `pnpm vitest run tests/unit/canal-oficial-etiqueta-na-aba.test.tsx` segue verde.
- [ ] **Step 3: Commit** `feat(meta): conectar pela janela oficial da Meta`.

### Task 7: Laço de retorno — token que deixou de valer vira aviso

**Files:**
- Modify: o ponto de envio do canal oficial (`lib/channels/adapters/meta-cloud.ts`) **se** ainda não tratar `error.code === 190`
- Test: `lib/channels/adapters/meta-cloud.test.ts` (ou o existente equivalente)

- [ ] **Step 1:** `grep -rn "190" lib/channels/adapters/meta-cloud.ts lib/channels/meta` — se já houver aviso na Central para token inválido, registrar no PR e pular a task.
- [ ] **Step 2: Teste:** envio com Graph `{error:{code:190}}` → cria `agent_inbox_items` kind `meta_token_invalid` (uma vez por sessão aberta, sem duplicar) com texto "A conexão com a Meta expirou — reconecte em Conexões › API Oficial (Meta)".
- [ ] **Step 3:** FAIL → implementar (mesmo padrão de `message_send_stuck` em `app/api/v1/cron/recover-stuck-messages/route.ts`) → PASS.
- [ ] **Step 4: Commit** `feat(meta): token inválido abre aviso na Central`.

### Task 8: Prova pela tela, docs e fragmento

**Files:**
- Create: `tests/e2e/canal-oficial-janela-da-meta.spec.ts` (SDK falso injetado via `page.route("https://connect.facebook.net/**")`; Graph apontada para receptor local por `META_GRAPH_BASE_URL`)
- Modify: `.github/workflows/e2e.yml` (`SPECS_PARTE_*`) — ou `FORA_DO_CI` com motivo
- Create: `evidence/meta-embedded-signup/` (screenshots), `.changes/<slug>.md` (`capacidade_nova`)
- Modify: `docs/testing/user-journey-map.md`, spec da Meta em `docs/specs/` que descreve o POST manual

- [ ] **Step 1:** Spec Playwright: platform admin preenche App ID/config_id no `/admin/meta` → organização vê o botão em Conexões → SDK falso emite `FINISH` + `code` → tela mostra "Conectado" com número e estado do webhook e do registro → "Ver PIN" mostra 6 dígitos. Caso sem config: aviso, sem botão.
- [ ] **Step 2:** `pnpm playwright test tests/e2e/canal-oficial-janela-da-meta.spec.ts` → PASS; screenshots em `evidence/meta-embedded-signup/`.
- [ ] **Step 3:** Prova manual com o app real SOLUTCRM (domínio público HTTPS) — registrar resultado e prints em `evidence/meta-embedded-signup/real/`.
- [ ] **Step 4:** `pnpm gov:verify` e `pnpm test:db` com saída no padrão do CLAUDE.md (exit code + rodapé); `pnpm release:conferir`.
- [ ] **Step 5: Commit** `test(meta): prova da janela da Meta + docs + fragmento`.
