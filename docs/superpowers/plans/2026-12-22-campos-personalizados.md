# Campos personalizados Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tela "Campos personalizados" (menu CRM, abaixo de Contatos) que lista, cria, edita e exclui campos de negócio/contato/ambos por funil.

**Architecture:** Lógica pura em `lib/leads/campos-personalizados.ts` (agrupar definições em linhas, aplicar criação/edição/exclusão sobre o array `fields` de um funil). A página server lê `crm_pipelines` + `crm_stages` como `app/app/settings/tenant/pipelines/page.tsx`; o client grava o array inteiro pela server action existente `updatePipelineConfig(pipelineId, { fields })`. Sem migration.

**Tech Stack:** Next.js 16 App Router, React 19, TS, Zod, Vitest + Testing Library, shadcn/ui (Dialog, Select), `t()` de `useT`.

**Spec:** `docs/superpowers/specs/2026-12-22-campos-personalizados-design.md`

## Global Constraints

- Rota da página: `/app/campos-personalizados`. Item de menu: label "Campos personalizados", group "crm", section "O dia a dia da venda", `sidebar: true`, declarado em `lib/navigation/catalogo.ts` logo DEPOIS da entrada `/app/contacts`.
- "Pertence a": `Negócio` | `Contato` | `Ambos`. Negócio = definição sem a chave `escopo`; Contato = `escopo: "contato"`; Ambos = as duas definições, mesma `key`, mesmo `label`/`type`/`options`.
- Tipos: exatamente os do `customFieldSchema.type`, rótulos via `rotuloDoTipo` (`lib/schemas/rotulos-do-campo`).
- `key` gerada do nome (minúsculas, sem acento, espaços→`_`, regex `^[a-z][a-z0-9_]*$`, máx 40), imutável depois de criada.
- Teto: `MAX_CAMPOS_DO_NEGOCIO` (50) de negócio por funil — reusar `camposDoFunilPatchSchema`.
- Ver: role ≥ manager (mesmo gate de `pipelines/page.tsx`). Editar: `canEdit` = platform admin sem suporte OU role ≥ admin (mesma régua da linha 34 dessa page). Sem `canEdit` a tela é só leitura.
- Excluir não apaga valores gravados.
- Todo texto visível com `t()` e entrada `es` em `lib/i18n/dicionario.ts`.
- Fragmento `.changes/campos-personalizados.md` (`impacto: capacidade_nova`, `secao: adicionado`).

## Review Focus

- Nome cuja chave colide com outro campo do mesmo escopo no funil → erro "Já existe um campo com esse nome neste funil", nada gravado.
- Editar um "Ambos" para "Negócio" → some só a definição de contato; o valor do lado negócio permanece.
- Funil com 50 campos de negócio e criação de mais um (ou "Ambos") → mensagem do teto, nada gravado.
- Trocar de funil no popup depois de marcar etapas em "Exigir" → etapas marcadas são limpas (pertenciam ao funil anterior).
- Salvar falha (`forbidden_role`, `mfa_required`, `validation_failed`) → popup continua aberto com a mensagem; lista não muda.

---

### Task 1: Lógica pura dos campos personalizados

**Files:**
- Create: `lib/leads/campos-personalizados.ts`
- Test: `lib/leads/campos-personalizados.test.ts`

**Interfaces:**
- Produces:
  - `type PertenceA = "negocio" | "contato" | "ambos"`
  - `type LinhaDeCampo = { pipelineId: string; key: string; label: string; type: CustomFieldDef["type"]; pertenceA: PertenceA; negocio: CustomFieldDef | null; contato: CustomFieldDef | null }`
  - `linhasDoFunil(pipelineId: string, campos: CustomFieldDef[]): LinhaDeCampo[]` — junta negócio+contato de mesma key em uma linha "ambos", na ordem da primeira aparição.
  - `chaveDoNome(nome: string): string`
  - `type CampoDoFormulario = Omit<CustomFieldDef, "escopo"> & { pertenceA: PertenceA }`
  - `salvarCampo(campos: CustomFieldDef[], campo: CampoDoFormulario, chaveOriginal: string | null): { ok: true; campos: CustomFieldDef[] } | { ok: false; erro: "chave_repetida" | "teto" }` — `chaveOriginal=null` cria; senão substitui as definições daquela key no lugar (preserva posição), adicionando/removendo o lado conforme `pertenceA`.
  - `excluirCampo(campos: CustomFieldDef[], key: string): CustomFieldDef[]` — remove as duas definições da key.

- [ ] **Step 1: Write the failing tests** (`describe("campos personalizados")`):
  - `linhasDoFunil` com `[{key:"razao_social",label:"Razão Social",type:"text"}, {key:"razao_social",label:"Razão Social",type:"text",escopo:"contato"}, {key:"cpf",label:"CPF",type:"text",escopo:"contato"}]` → 2 linhas: `razao_social` com `pertenceA:"ambos"`, `cpf` com `"contato"`.
  - `chaveDoNome("Razão Social")` → `"razao_social"`; `chaveDoNome("  2º Telefone ")` → `"campo_2o_telefone"` (prefixo `campo_` quando não começa com letra); resultado ≤ 40 chars.
  - criar "ambos" num funil vazio → 2 definições, a de negócio SEM a chave `escopo` (`expect("escopo" in campos[0]).toBe(false)`), a outra `escopo:"contato"`.
  - criar com key já existente no mesmo escopo → `{ok:false, erro:"chave_repetida"}`.
  - editar "ambos"→"negocio" (chaveOriginal = key) → sobra 1 definição sem `escopo`, na mesma posição.
  - editar mudando label/type de um "ambos" → as duas definições mudam.
  - 50 de negócio + criar "negocio" → `{ok:false, erro:"teto"}`; + criar "contato" → ok.
  - `excluirCampo` de key "ambos" → remove as duas; outras intactas.
- [ ] **Step 2: Run** `pnpm vitest run lib/leads/campos-personalizados.test.ts` — Expected: FAIL (módulo inexistente).
- [ ] **Step 3: Implement** as funções acima. Teto com `MAX_CAMPOS_DO_NEGOCIO` de `lib/schemas/settings`; escopo lido via `escopoDoCampo`. Acentos via `normalize("NFD").replace(/[\u0300-\u036f]/g,"")`.
- [ ] **Step 4: Run** o mesmo comando — Expected: PASS.
- [ ] **Step 5: Commit** `feat(campos): lógica de linhas, criação, edição e exclusão de campos personalizados`.

### Task 2: Página, popup e porta no menu

**Files:**
- Create: `app/app/campos-personalizados/page.tsx`, `app/app/campos-personalizados/_client.tsx`, `app/app/campos-personalizados/_client.test.tsx`
- Modify: `lib/navigation/catalogo.ts`, `lib/i18n/dicionario.ts`
- Create: `.changes/campos-personalizados.md`

**Interfaces:**
- Consumes: Task 1 inteira; `updatePipelineConfig(pipelineId, { fields })` de `@/app/actions/settings/updatePipelineConfig` (retorna `{ok:true}|{ok:false,error}`); `camposDoFunil(settings)`; `rotuloDoTipo(type)`; `OpcoesDaLista` e os helpers `tipoTemOpcoes`, `normalizaObrigatorioEm`, `escreveMostrarQuando` exportados de `app/app/settings/tenant/pipelines/_client.tsx` (reusar, não copiar).
- Produces: `CamposPersonalizadosClient({ funis, etapas, canEdit }: { funis: { id: string; name: string; fields: CustomFieldDef[] }[]; etapas: EtapaDoFunil[]; canEdit: boolean })`.

- [ ] **Step 1: Write the failing tests** (`_client.test.tsx`, mock de `updatePipelineConfig`):
  - renderiza uma linha por campo com nome, tipo ("Texto curto"), funil e "Ambos"/"Negócio"/"Contato".
  - filtro de funil esconde linhas de outro funil.
  - "Criar novo campo" abre o popup com os selects "Funil", "Tipo" e "Este campo pertence a" contendo as opções "Negócio", "Contato", "Ambos".
  - salvar "Ambos" chama `updatePipelineConfig(funilId, { fields })` com as duas definições.
  - trocar de funil no popup limpa etapas marcadas em "Exigir o preenchimento".
  - nome repetido → mostra "Já existe um campo com esse nome neste funil" e NÃO chama a action.
  - action devolve `{ok:false,error:"forbidden_role"}` → popup continua aberto com mensagem de erro.
  - `canEdit=false` → sem botão "Criar novo campo" nem lixeira.
- [ ] **Step 2: Run** `pnpm vitest run app/app/campos-personalizados` — Expected: FAIL.
- [ ] **Step 3: Implement** `page.tsx` (mesmas consultas e gates de `app/app/settings/tenant/pipelines/page.tsx`, funis não arquivados) e `_client.tsx` (lista + `Dialog` com: Funil, Nome, Tipo, Pertence a, Opções quando `tipoTemOpcoes`, Exigir o preenchimento com etapas do funil escolhido + Ao ganhar/Ao perder, Mostrar só quando). Excluir pede confirmação "Excluir o campo? Os valores já preenchidos continuam guardados." Após salvar, `router.refresh()`. Entrada no catálogo depois de Contatos; dicionário `es` para cada string nova; fragmento `.changes`.
- [ ] **Step 4: Run** `pnpm vitest run app/app/campos-personalizados lib/leads/campos-personalizados.test.ts tests/unit/navegacao-completude.test.ts tests/unit/i18n-espanhol-cobre-a-tela.test.ts` — Expected: os testes novos e o de navegação PASS (o de i18n já falhava 3 casos na main; não pode falhar MAIS que isso).
- [ ] **Step 5:** `pnpm typecheck` e `npx eslint app/app/campos-personalizados lib/leads/campos-personalizados.ts lib/navigation/catalogo.ts` — Expected: zero erros.
- [ ] **Step 6: Commit** `feat(campos): tela Campos personalizados no menu CRM`.
