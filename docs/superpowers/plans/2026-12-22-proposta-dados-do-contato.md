# Proposta puxa dados do contato Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Contratante ganha representante (nome, CPF) e é preenchido a partir do contato do lead, ao criar e por um botão que só completa vazios.

**Architecture:** Lógica pura em `lib/propostas/contratante-do-contato.ts`; o snapshot existente (`snapshotDoContrato` em `app/api/v1/proposals/[id]/route.ts`) passa a usá-la; nova rota GET `app/api/v1/proposals/[id]/dados-do-contato/route.ts` devolve a parte puxada; o form `DadosDoContratoForm` ganha os 2 campos e o botão; os 4 visuais do PDF mostram o representante.

**Tech Stack:** Next.js 16, React 19, TS, Zod, Vitest, @react-pdf/renderer.

**Spec:** `docs/superpowers/specs/2026-12-22-proposta-dados-do-contato-design.md`

## Global Constraints

- `Parte` ganha `representante_nome` (max 200) e `representante_cpf` (max 20), ambos `z.string().max(n).default("")` em `parteSchema` (`lib/propostas/estrutura.ts`) e `""` em `parteVazia()`.
- Rótulos de UI: "Representante — Nome", "Representante — CPF"; botão "Puxar dados do contato"; toast de sucesso "Dados do contato preenchidos nos campos vazios"; sem contato: "Esta proposta não tem contato vinculado".
- Variáveis: `contratante.representante_nome` → "Nome do representante do contratante", `contratante.representante_cpf` → "CPF do representante do contratante" em `ROTULO_DA_VARIAVEL`.
- Chaves de campo personalizado: `razao_social`, `cnpj`, `cpf`; fallback por rótulo normalizado "razao social", "cnpj", "cpf".
- Cidade/UF: `"${city}/${state}"`, ou só o que existir. Endereço: `[street, number, complement, district]` não vazios unidos por ", ".
- Sem migration. Todo texto visível com `t()` + entrada `es` no dicionário. Fragmento `.changes/proposta-dados-do-contato.md` (`capacidade_nova`, `adicionado`).
- Leitura de contato SEMPRE com `.eq("organization_id", orgId)` da sessão.

## Review Focus

- Proposta antiga sem os campos novos no jsonb → abre e salva sem erro (defaults "").
- Botão com campos já preenchidos à mão → nenhum valor digitado é sobrescrito.
- Contato sem razão social → nome do contratante = nome do contato.
- Proposta sem contato → mensagem "Esta proposta não tem contato vinculado", nada muda.
- Contato de outra organização (id forjado) → 404, nada vaza.

---

### Task 1: Lógica pura e snapshot

**Files:**
- Create: `lib/propostas/contratante-do-contato.ts`, `lib/propostas/contratante-do-contato.test.ts`
- Modify: `lib/propostas/estrutura.ts`, `app/api/v1/proposals/[id]/route.ts`, `lib/propostas/documento/rotulos-das-variaveis.ts`, `lib/propostas/documento/campos-inseriveis.ts` (se `PARTE` lista chaves fixas)

**Interfaces:**
- Produces:
  - `type ContatoParaContrato = { name: string|null; display_name: string|null; phone_number: string|null; email: string|null; street?: string|null; number?: string|null; complement?: string|null; district?: string|null; city?: string|null; state?: string|null; zip_code?: string|null; custom_fields: Record<string, unknown>|null }`
  - `contratanteDoContato(contato: ContatoParaContrato, definicoes: CustomFieldDef[]): Parte`
  - `completarVazios(atual: Parte, puxado: Parte): Parte` — mantém todo campo de `atual` com texto (após trim); preenche os vazios com `puxado`.
  - `async lerContratanteDoContato(supabase, orgId: string, contactId: string): Promise<Parte | null>` — lê o contato (colunas acima + custom_fields, filtrando org) e as definições `settings.fields` dos funis da org; devolve `contratanteDoContato(...)`.

- [ ] **Step 1: Failing tests** em `contratante-do-contato.test.ts`:
  - contato com custom `{razao_social:"ACME LTDA", cnpj:"12.345.678/0001-90", cpf:"123.456.789-00"}`, name "Fabio", endereço completo → nome "ACME LTDA", documento cnpj, representante_nome "Fabio", representante_cpf cpf, endereco "Rua A, 10, Sala 2, Centro", cidade_uf "Franca/SP", cep, telefone, email.
  - sem razão social → nome = nome do contato.
  - custom com chave `campo_x` cujo rótulo na definição é "Razão Social" → achado pelo rótulo.
  - só cidade, sem UF → "Franca".
  - `completarVazios({...vazia, nome:"Digitado"}, puxado)` → nome "Digitado", demais do puxado.
  - `dadosDoContratoSchema` parseia contratante antigo sem `representante_*` → ambos "".
- [ ] **Step 2:** `pnpm vitest run lib/propostas/contratante-do-contato.test.ts` → FAIL.
- [ ] **Step 3:** Implementar; `snapshotDoContrato` passa a usar `lerContratanteDoContato` quando há contato; acrescentar os 2 rótulos de variável e incluir as chaves novas onde `PARTE`/visuais iteram as chaves da parte.
- [ ] **Step 4:** `pnpm vitest run lib/propostas app/api/v1/proposals` → PASS (os testes existentes de proposta também).
- [ ] **Step 5:** Commit `feat(proposta): contratante puxado do contato, com representante`.

### Task 2: Botão, campos no form e representante no PDF

**Files:**
- Create: `app/api/v1/proposals/[id]/dados-do-contato/route.ts` + `route.test.ts`
- Modify: `app/app/proposals/_components/DadosDoContratoForm.tsx` (+ teste), os 4 visuais em `lib/propostas/documento/visuais/` (blocos, executivo, minimalista, noturna), `lib/i18n/dicionario.ts`
- Create: `.changes/proposta-dados-do-contato.md`

**Interfaces:**
- Consumes: `lerContratanteDoContato`, `completarVazios`, `Parte` (Task 1).
- Produces: `GET /api/v1/proposals/[id]/dados-do-contato` → `ok({ contratante: Parte })`; 404 `not_found` se proposta não é da org; 422 `sem_contato` se proposta sem `contact_id`. Auth `requireRole("agent")`, `sePropostasDesligadas` como as rotas irmãs, proposta lida com `.eq("organization_id", orgId)`.

- [ ] **Step 1: Failing tests**: rota (200 com parte; 404 org alheia; 422 sem contato); form: renderiza "Representante — Nome"/"Representante — CPF"; clicar "Puxar dados do contato" com `nome` já "Digitado" mantém "Digitado" e preenche CNPJ/CEP; resposta 422 mostra "Esta proposta não tem contato vinculado". PDF: helper/visual mostra "Representante: Fabio, CPF 123.456.789-00" quando preenchido e nada quando vazio (testar ao menos no visual Noturna e no Blocos via texto renderizado ou função de linhas existente).
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** Implementar rota, form (2 inputs no bloco Contratante + botão no cabeçalho do bloco, só para contratante), linha do representante nos 4 visuais, dicionário `es`, fragmento.
- [ ] **Step 4:** `pnpm vitest run lib/propostas app/api/v1/proposals app/app/proposals` → PASS; tsc 0 erros nos arquivos tocados; eslint limpo.
- [ ] **Step 5:** Commit `feat(proposta): botão Puxar dados do contato e representante no PDF`.
