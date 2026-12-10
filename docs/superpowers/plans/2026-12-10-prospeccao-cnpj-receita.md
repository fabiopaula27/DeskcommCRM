# Prospecção CNPJ Receita Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Página "Prospecção CNPJ Receita" que busca empresas na API do Sistema Receita e as guarda como candidatas de prospecção, virando contato só no primeiro envio.

**Architecture:** Uma campanha de `prospecting_campaigns` com `search.origem = "receita"`, alimentada por um cliente HTTP da API do Sistema Receita. A importação reusa `gravarCandidatos` (como a planilha, `origem: "importacao"`), a verificação de WhatsApp reusa `verificarWhatsappPendentes`, e o envio/conversão em contato é o `tickProspecting` existente. O agendamento de importação roda no cron `app/api/v1/cron/prospecting`.

**Tech Stack:** Next.js 16 Route Handlers, Zod, pg (`withProspectingLock`), Supabase (RLS), AES-GCM (`lib/crypto/aes_gcm.ts`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-prospeccao-cnpj-receita-design.md`

## Global Constraints

- Contato/lead nasce **só no primeiro envio** — nenhum código novo insere em `contacts`/`crm_leads`.
- Chave da API: cifrada com `encryptKey`/`decryptKey`; nunca em log, resposta, query string. Resposta mostra só `last4`.
- Chamada à API: `Authorization: Bearer <chave>`, `redirect: "error"`, `cache: "no-store"`, timeout 15 s; base URL `https:` obrigatório (exceto `http://localhost`/`127.0.0.1` fora de produção).
- Candidato: `place_id = "cnpj:" + <14 dígitos>`; telefone por `normalizeProspectPhone`.
- Sócio administrador = qualificação em `[5, 10, 16, 49]`.
- Filtros ocultos: `FILTROS_RECEITA_OCULTOS = ["capital_social", "idade", "score"]`; parâmetros enviados `capital_social_min/max`, `idade_min/max`, `score_min/max`.
- Agendamento: limite diário 1–1000, intervalo em segundos ≥ 0, janela hora início < fim, dias 0–6, fuso IANA, duração 1–12 semanas.
- Migration: `supabase/migrations/<ts>_<NNNN>_prospeccao_receita.sql` com `-- manifest:` + apêndice idempotente no `supabase/baseline.sql`; NNNN = próximo após 9123 (conferir com `pnpm checar:colisao-de-migration`); função/tabela nova revoga `public, anon`.
- Rotas: `getUser()`, admin client filtrando `organization_id` do cookie, `requireRole(admin)` para configurar, `requireSupportWrite(` antes de efeito, audit em mutação, `ok()/fail()`.
- Tela nova com porta em `lib/navigation/catalogo.ts` (group `crm`, section "O dia a dia da venda", `minRole: "admin"`).
- Sem `console.log`.

## Review Focus

1. API do Sistema Receita fora do ar / 401 / 429 → busca não quebra a campanha; mensagem clara; 429 respeita `Retry-After` (teste no Task 2).
2. CNPJ já importado em outra busca com "Permitir duplicados" desligado → não entra de novo (teste no Task 4).
3. Empresa sem telefone ou telefone inválido → candidata `skipped` com motivo, não erro (teste no Task 4).
4. Importação diária repetida no mesmo dia (cron roda várias vezes) → não passa do limite diário (teste no Task 5).
5. Chave trocada/removida enquanto busca roda → próxima rodada falha com mensagem de integração, campanha pausa (teste no Task 5).

---

### Task 1: Banco — configurações da integração

**Files:**
- Create: `supabase/migrations/<ts>_<NNNN>_prospeccao_receita.sql`
- Modify: `supabase/baseline.sql` (apêndice antes do bloco final de varredura anon)
- Test: `tests/invariants/prospeccao-receita.test.ts`

**Interfaces:**
- Produces: tabela `public.prospecting_receita_settings(organization_id uuid pk references organizations on delete cascade, base_url text not null, api_key_ciphertext bytea not null, api_key_iv bytea not null, api_key_tag bytea not null, api_key_last4 text not null, last_check_at timestamptz, last_check_error text, updated_by uuid references auth.users, updated_at timestamptz default now())`, RLS `tenant_isolation_prospecting_receita_settings_all`, grants só `service_role` para colunas cifradas (`authenticated` sem select).

- [ ] **Step 1:** Escrever invariante: dois tenants; `authenticated` do tenant A não lê linha do B; `anon` não lê nada; `authenticated` não lê `api_key_ciphertext`.
- [ ] **Step 2:** Rodar `pnpm test:db tests/invariants/prospeccao-receita.test.ts` → FAIL (tabela não existe). Sem Docker local: registrar "não medido" no relatório.
- [ ] **Step 3:** Escrever migration + apêndice idempotente (`create table if not exists`, `drop policy if exists`/`create policy`, `revoke all ... from public, anon, authenticated; grant all ... to service_role`).
- [ ] **Step 4:** Rodar de novo → PASS (ou "não medido" justificado). Rodar `pnpm vitest run tests/unit/manifest-x-migrations.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(prospeccao-receita): tabela de configuração da integração`.

### Task 2: Cliente da API do Sistema Receita + filtros

**Files:**
- Create: `lib/prospecting/receita/filtros.ts`, `lib/prospecting/receita/cliente.ts`
- Test: `lib/prospecting/receita/filtros.test.ts`, `lib/prospecting/receita/cliente.test.ts`

**Interfaces:**
- Produces:
  - `filtrosReceitaSchema` (Zod) → `FiltrosReceita = { cnae: number[]; incluir_secundarios: boolean; uf: string[]; municipio: number[]; situacao: "ATIVA"|"BAIXADA"|"INAPTA"|"SUSPENSA"|"NULA"; porte?: "ME"|"EPP"|"DEMAIS"; mei?: boolean; simples?: boolean; matriz_filial?: "MATRIZ"|"FILIAL"; tem_email?: boolean; tem_telefone?: boolean; capital_social_min?: number; capital_social_max?: number; idade_min?: number; idade_max?: number; score_min?: number; score_max?: number }` (min ≤ max validado).
  - `FILTROS_RECEITA_OCULTOS: readonly ("capital_social"|"idade"|"score")[]`.
  - `filtrosParaQuery(f: FiltrosReceita): URLSearchParams` (listas repetem a chave; omite undefined).
  - `class ReceitaApiError extends ProspectingError { kind: "auth"|"forbidden"|"rate_limit"|"unavailable"|"invalid"; retryAfterMs?: number }`.
  - `criarClienteReceita(cfg: { baseUrl: string; apiKey: string; fetchImpl?: typeof fetch }): { listarEmpresas(f: FiltrosReceita, cursor?: string | null, limite?: number): Promise<{ empresas: EmpresaReceita[]; proximo: string | null; total?: number }>; detalharEmpresa(cnpj: string): Promise<EmpresaReceita & { socios: SocioReceita[] }>; testar(): Promise<void> }`.
  - `EmpresaReceita` = colunas da API (cnpj, razao_social, nome_fantasia, situacao, matriz_filial, porte, mei, simples, cnae_principal, uf, municipio, email, telefone, data_abertura); `SocioReceita = { nome: string; qualificacao: number; qualificacao_descricao?: string }`.
- Ler o formato exato das respostas no clone do Sistema Receita (`api/app/routes/v1.py`) — o `$TEMP/sistema-receita-src/repo` ou `https://github.com/fabiopaula27/Sistema-Receita`.

- [ ] **Step 1:** Testes: `filtrosParaQuery` gera `cnae=4711302&cnae=4712100&uf=SP`; schema recusa `capital_social_min > max`; cliente manda header `Authorization: Bearer k` e nunca a chave na URL; 401→`kind:"auth"`, 403→`forbidden`, 429 com `Retry-After: 30`→`rate_limit`, `retryAfterMs: 30000`; 503/timeout→`unavailable`; resposta fora do schema→`invalid`; `escopo` é `"campanha"` em todos.
- [ ] **Step 2:** `pnpm vitest run lib/prospecting/receita` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `pnpm vitest run lib/prospecting/receita` → PASS.
- [ ] **Step 5:** Commit `feat(prospeccao-receita): cliente da API e filtros`.

### Task 3: Configuração da integração (rota)

**Files:**
- Create: `lib/prospecting/receita/config.ts`, `app/api/v1/prospecting/receita/config/route.ts`
- Test: `app/api/v1/prospecting/receita/config/route.test.ts`

**Interfaces:**
- Consumes: `criarClienteReceita`.
- Produces: `lerConfigReceita(admin, org): Promise<{ baseUrl: string; apiKey: string } | null>`; `GET` → `{ data: { configurado, base_url, api_key_last4, last_check_at, last_check_error } }`; `PUT { base_url, api_key? }` (admin; sem `api_key` mantém a atual) testa a conexão antes de gravar, audita `prospecting.receita_config_updated`; `POST .../config/testar` (admin) → `{ data: { ok, erro? } }`; `DELETE` remove.

- [ ] **Step 1:** Testes: agent recebe 403; resposta nunca contém a chave; `base_url` `http://exemplo.com` em produção → 422; teste de conexão falhando com 401 → 422 `receita_auth` e nada gravado; `organization_id` no body → 422.
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar. **Step 4:** Rodar → PASS.
- [ ] **Step 5:** Commit `feat(prospeccao-receita): configuração da integração`.

### Task 4: Criar busca e importar empresas (lógica)

**Files:**
- Create: `lib/prospecting/receita/busca.ts`
- Modify: `lib/prospecting/schema.ts` (tipo `BuscaDaReceita`), `lib/prospecting/store.ts` só se precisar exportar helper
- Test: `lib/prospecting/receita/busca.test.ts`

**Interfaces:**
- Consumes: cliente (Task 2), `gravarCandidatos`, `withProspectingLock`, `normalizeProspectPhone`.
- Produces:
  - `BuscaDaReceita = { origem: "receita"; name: string; niche: string; blacklist_cnpjs: string[]; filtros: FiltrosReceita; agendamento: AgendamentoReceita; enriquecimento: { dados_socios: boolean; apenas_socio_admin: boolean; verificar_whatsapp: boolean; permitir_duplicados: boolean }; cursor: string | null; importados_hoje: number; dia_da_contagem: string | null; termina_em: string; esgotada: boolean }`.
  - `AgendamentoReceita = { limite_diario: number; intervalo_segundos: number; hora_inicio: string; hora_fim: string; fuso: string; dias: number[]; semanas: number }`.
  - `criarBuscaReceita(pool, org, requestId, actor, input): Promise<Campaign>` — cria campanha `draft` com `search: BuscaDaReceita` (idempotente por `request_id`).
  - `empresaParaProspect(e: EmpresaReceita, socios: SocioReceita[] | null, apenasAdmin: boolean): Prospect` — `key: "cnpj:"+cnpj`, `name: nome_fantasia || razao_social`, `phone: normalizeProspectPhone(telefone)`, `emails: email ? [email] : []`, `category: String(cnae_principal)`, `address: municipio/uf`, `custom_fields: { cnpj, razao_social, socio_administrador }` (nomes dos sócios filtrados, juntados por ", ").
  - `importarLoteReceita(db, org, campanha, cliente, agora: Date): Promise<{ inseridos: number; pulados: number; esgotou: boolean }>` — pega até `limite_diario - importados_hoje` (por dia no fuso), respeita blacklist, pula CNPJ já existente na org quando `permitir_duplicados=false` (para duplicados permitidos, `key` passa a `cnpj:<cnpj>:<campaignId>`), grava cursor/contagem em `search`.

- [ ] **Step 1:** Testes (`empresaParaProspect` e `importarLoteReceita` com cliente falso e `db` de teste que registra queries): só sócios com qualificação 5/10/16/49 quando `apenasAdmin`; sem telefone → `phone: null` (a esteira o pula); CNPJ da blacklist não entra; segunda chamada no mesmo dia com `importados_hoje = limite` não chama a API; virada de dia no fuso zera a contagem; `proximo: null` → `esgotou: true`; nenhuma query toca `contacts`/`crm_leads`.
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar. **Step 4:** Rodar → PASS.
- [ ] **Step 5:** Commit `feat(prospeccao-receita): criar busca e importar empresas`.

### Task 5: Rotas da busca + agendamento no cron

**Files:**
- Create: `app/api/v1/prospecting/receita/route.ts` (POST criar, GET listar buscas `origem=receita`), `app/api/v1/prospecting/receita/previa/route.ts` (POST: filtros → amostra de 10 + total, sem gravar)
- Modify: `app/api/v1/cron/prospecting/route.ts` (ou `lib/prospecting/worker.ts` `tickProspecting`) para, antes do envio, rodar `importarLoteReceita` nas campanhas `running` com `origem="receita"` dentro da janela/dia do agendamento e respeitando `intervalo_segundos` entre rodadas; depois `verificarWhatsappPendentes` quando `verificar_whatsapp`; ao passar de `termina_em` ou `esgotada` sem fila → `completed`.
- Test: `app/api/v1/prospecting/receita/route.test.ts`, `lib/prospecting/receita/agendamento.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4; `activateCampaign`, `verificarWhatsappPendentes`, `consultaPelaConexao`.
- Produces: `deveImportarAgora(ag: AgendamentoReceita, ultimaRodada: string | null, agora: Date): boolean`.

- [ ] **Step 1:** Testes: `deveImportarAgora` falso fora da janela, em dia não marcado, antes do intervalo; verdadeiro dentro. Rota: agent → 403; sem integração → 409 `receita_nao_configurada`; filtros inválidos → 422; prévia nunca grava candidato. Cron: `ReceitaApiError kind:"auth"` → campanha `paused` com mensagem "Integração com o Sistema Receita recusou a chave. Confira em Configurar integração."; `rate_limit` → só adia; audit só quando importou algo.
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar. **Step 4:** Rodar → PASS; `pnpm vitest run tests/unit/cron-audita-so-quando-ha-efeito.test.ts tests/unit/suporte-cobertura-de-efeitos.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(prospeccao-receita): rotas da busca e agendamento`.

### Task 6: Página e formulário

**Files:**
- Create: `app/app/prospecting-receita/page.tsx`, `app/app/prospecting-receita/_client.tsx`, `app/app/prospecting-receita/_form.tsx` (abas Informações/Filtros/Agendamento/Enriquecimento), `app/app/prospecting-receita/_config-dialog.tsx`
- Modify: `lib/navigation/catalogo.ts` (entrada `href: "/app/prospecting-receita"`, label "Prospecção CNPJ Receita", icon "Building2", group "crm", section "O dia a dia da venda", minRole "admin")
- Test: `app/app/prospecting-receita/_form.test.tsx`

**Interfaces:**
- Consumes: rotas das Tasks 3 e 5; `FILTROS_RECEITA_OCULTOS`; para "Preparar abordagem"/"Acompanhar resultados" reusar os componentes de `app/app/prospecting/_client.tsx` (extrair para `app/app/prospecting/_components/` só o necessário, sem mudar comportamento da Prospecção).

- [ ] **Step 1:** Testes: aba Informações não tem campo de webhook; campos capital/idade/score não renderizam; "Salvar" desabilitado sem nome ou sem CNAE/UF; estimativa "~N empresas" = `limite_diario × dias marcados × semanas`; sem integração mostra botão "Configurar integração" e esconde o formulário.
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar no visual da Prospecção. **Step 4:** Rodar → PASS; `pnpm vitest run tests/unit/navegacao-completude.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(prospeccao-receita): página e formulário`.

### Task 7: Verificação final

- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test:unit > /tmp/vt.log 2>&1; echo exit=$?` — comparar falhas com a linha de base anterior; nenhuma nova.
- [ ] Fragmento `.changes/` (`capacidade_nova`) e `pnpm release:conferir`.
- [ ] Relatar o que não foi medido (test:db sem Docker, prova pela tela).
- [ ] Commit.
