# Proposta sem seções fixas, PDF corporativo e parcelamento no fim — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A proposta nova começa sem seções. O PDF passa a ter os visuais
Executivo e Minimalista, além do Padrão. O parcelamento sai da Nova proposta e
vai para o fim do editor.

**Architecture:** Ajustes em peças que já existem:

- o vocabulário em `lib/propostas/estrutura.ts`;
- o registro em `lib/propostas/documento/visuais/`;
- o POST de criação;
- as telas `novo/_client.tsx` e `[id]/_client.tsx`.

**Tech Stack:** Next.js 16, React 19, TS, Zod, Vitest, @react-pdf/renderer.

**Spec:** `docs/superpowers/specs/2026-12-16-proposta-sem-secoes-fixas-pdf-corporativo-design.md`.
Mockup aprovado: `.superpowers/brainstorm/230-1797426403/content/pdf-corporativo.html`
(opções A e C).

## Global Constraints

- **Visuais:** os slugs válidos são exatamente `padrao`, `executivo` e
  `minimalista`. Os nomes são "Padrão (atual)", "Executivo" e "Minimalista".
  - `lerVisual` mapeia `classico|moderno|corporativo|elegante|contrato_verde`
    para `executivo`. Qualquer outro valor desconhecido vira `padrao`.
- **Defaults:**
  - o POST de criação grava `secoes: []` e `visual_slug: 'executivo'`, e não
    grava `template_slug`;
  - o default da coluna no banco não muda. Não há migration.
- **Cores:**
  - a cor de destaque é o `accent_hex` da org; sem ele, #2E6BD8;
  - o azul-escuro do Executivo é #1F2A44.
- **Texto do aviso:** "A soma das parcelas (R$ X) não bate com o total dos
  produtos (R$ Y)."
- **Regras que continuam valendo:**
  - só a marca da organização no PDF;
  - margem superior em todas as páginas;
  - assinaturas por último;
  - "Válida até" só na proposta;
  - `padrao` idêntico ao de hoje.
- **i18n:** todo texto novo de tela tem entrada `es` em
  `lib/i18n/dicionario.ts`.
- **Tipos:** antes de cada commit, rode
  `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`.
  Zero erros fora de `lib/agenda`, `lib/channels/evolution`, `lib/relatorios`
  e `tests/`. É a checagem que o build da imagem usa; um erro aqui já
  quebrou a publicação uma vez.

## Review Focus

1. **Proposta antiga com `visual_slug = 'corporativo'`:** o PDF sai no
   Executivo, sem erro.
2. **Proposta nova sem nenhuma seção:** abre, gera prévia e envia sem quebrar.
3. **"Gerar parcelas" com total 0:** ninguém deve conseguir gerar parcelas de
   R$ 0. O botão fica desabilitado com a dica "Adicione produtos para
   parcelar.".

---

### Task 1: Vocabulário de visuais + POST sem seções

**Files:**
- Modify: `lib/propostas/estrutura.ts` e o seu teste.
- Modify: `app/api/v1/proposals/route.ts` (POST).
- Modify: o enum `visual_slug` do PATCH em `app/api/v1/proposals/[id]/route.ts`.
- Test: os testes co-localizados.

**Interfaces:**
- Produces: `VisualSlug = "padrao" | "executivo" | "minimalista"`, e
  `VISUAIS` com os 3. `lerVisual` com o mapeamento legado.

- [ ] **Step 1: Testes:**
  - `lerVisual("corporativo")` devolve `"executivo"`;
  - `lerVisual("xyz")` devolve `"padrao"`;
  - `VISUAIS.map(v=>v.slug)` é igual a `["padrao","executivo","minimalista"]`;
  - o POST insere `secoes: []` e `visual_slug: "executivo"`, sem
    `template_slug`;
  - o PATCH com `visual_slug:"classico"` dá 422.
- [ ] **Step 2: Implemente.** Se o PDF quebrar a compilação nesta task, ajuste
  o registro para apontar os slugs removidos para o layout `padrao`
  temporariamente. A Task 2 substitui.
- [ ] **Step 3:** rode `pnpm vitest run lib/propostas app/api/v1/proposals` e o
  tsc dos Global Constraints.
- [ ] **Step 4: Commit** `feat(propostas): visuais executivo/minimalista e proposta nova sem seções`

### Task 2: PDF — Executivo e Minimalista

**Files:**
- Create: `lib/propostas/documento/visuais/executivo.tsx` e `minimalista.tsx`.
- Delete: `classico.tsx`, `moderno.tsx`, `corporativo.tsx`, `elegante.tsx` e
  `contrato-verde.tsx`, e os testes que os citam.
- Modify: `visuais/index.ts`, `blocos.tsx` (só o necessário) e
  `pdf-do-documento.test.ts`.

**Interfaces:**
- Consumes: Task 1, e `DocumentoPdfInput` como está.

- [ ] **Step 1: Testes:**
  - para `executivo` e `minimalista`, gera um Buffer que começa com `%PDF`,
    nos dois casos: proposta e contrato nº 18 com 5 parcelas;
  - a árvore contém "CONTRATO Nº 18", "CONTRATANTE", "DADOS DO PAGAMENTO" e as
    assinaturas por último;
  - a página tem padding superior ≥ 28;
  - o `accent_hex` da org substitui #2E6BD8;
  - `padrao` continua passando os testes atuais sem edição.
- [ ] **Step 2: Implemente** fiel às descrições da spec e ao mockup.
  - O Executivo leva o rodapé "Página X de Y", com a prop `render` do
    react-pdf e `fixed`.
- [ ] **Step 3: Evidência:** renderize as amostras (proposta e contrato de cada
  visual) para
  `C:/Users/Desenvolvedor/AppData/Local/Temp/claude/c--Users-Desenvolvedor-Documents-Claude-code-crm-DeskcommCRM-main/a4ab3fe9-afe5-4482-b008-eabd9ffe2809/scratchpad/amostras-proposta-v2/`
  com um script de teste não commitado. Ele precisa de
  `// @vitest-environment node`.
  - Abra cada PDF com o Read e confira que nada fica cortado ou sobreposto.
- [ ] **Step 4:** rode `pnpm vitest run lib/propostas` e o tsc.
- [ ] **Step 5: Commit** `feat(propostas): PDF corporativo — Executivo e Minimalista`

### Task 3: Telas — parcelamento no fim, nova proposta limpa

**Files:**
- Modify: `app/app/proposals/novo/_client.tsx`, onde sai o
  `ParcelamentoEditor` e o envio de `parcelas`.
- Modify: `app/app/proposals/[id]/_client.tsx`, onde o `ParcelamentoEditor`
  vai para depois do bloco de itens e Total, como última seção do editor.
- Modify: `app/app/proposals/_components/ParcelamentoEditor.tsx`, com o novo
  texto do aviso e "Gerar parcelas" desabilitado quando `totalCents <= 0`,
  com a dica "Adicione produtos para parcelar.".
- Modify: `DocumentoCanvas`, se for preciso, para que uma proposta com
  `secoes: []` e sem modelo mostre só o estado vazio ("Nenhuma seção. Adicione
  pelo painel ao lado."), sem seletor de modelo nem quadro de pendências.
- Modify: `lib/i18n/dicionario.ts`.
- Test: os testes dos componentes e dos clients.

- [ ] **Step 1: Testes:**
  - a Nova proposta não renderiza "Parcelar";
  - no editor, o "Parcelar" aparece depois do "Total" (compare a ordem dos
    nós no DOM);
  - com total 0, o botão fica desabilitado e a dica aparece;
  - com total 100000 e uma linha editada, aparece o texto novo do aviso;
  - com `secoes: []` e sem modelo, aparece o estado vazio e não aparece
    "Modelo do documento".
- [ ] **Step 2: Implemente.**
- [ ] **Step 3:** rode `pnpm vitest run app/app/proposals tests/unit/i18n`, o
  eslint e o tsc.
- [ ] **Step 4: Commit** `feat(propostas): parcelamento no fim do editor e nova proposta sem seções`
