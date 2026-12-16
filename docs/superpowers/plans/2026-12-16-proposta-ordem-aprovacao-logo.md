# Proposta: Aprovação opcional, ordem do PDF e logo fictícia — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aprovação deixa de ser fixa (vira opção do painel), os visuais Executivo e Minimalista passam a ter a ordem Serviços → Pagamento → Total → seções, e o cabeçalho mostra uma logo fictícia "SUA LOGO".

**Architecture:** Mudança em dados estáticos (catálogo de modelos, `SECOES_PADRAO`), no painel lateral e em dois arquivos de visual do PDF. Sem SQL, sem rota nova.

**Tech Stack:** Next.js 16, React 19, TypeScript, Vitest, @react-pdf/renderer.

**Spec:** docs/superpowers/specs/2026-12-16-proposta-ordem-aprovacao-logo-design.md

## Global Constraints

- Título da seção: "Aprovação"; id `aprovacao`.
- Texto do logo fictício: "SUA LOGO" (quadro cinza, nos visuais `executivo` e `minimalista`, sempre — mesmo com logo cadastrada).
- O visual `padrao` (`lib/propostas/documento/visuais/padrao.tsx`) e `blocos.tsx#blocosDoDocumento` NÃO mudam.
- Ordem nos dois visuais: cabeçalho → título → partes → itens + total → DADOS DO PAGAMENTO → condições/validade → seções (ordem do usuário) → assinaturas (só contrato).
- Sem SQL. Strings novas de tela com entrada `es` em `lib/i18n/dicionario.ts`.
- Antes de commitar: `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` com 0 erros nos arquivos tocados.

## Review Focus

- Proposta existente com a seção `approval` vinda do modelo: continua aparecendo no PDF e pode ser removida pelo painel.
- Proposta sem itens e sem parcelas: o PDF não mostra tabelas vazias nem quebra a ordem (seções logo após as partes).
- Contrato longo (60 parcelas, 40 itens): seções e assinaturas vêm depois do pagamento, sem sobreposição (o teste existente de tabelas longas continua verde).
- Seções com ids de investimento (`investimento`, etc.) nos visuais novos não reinserem a tabela de itens no meio.

---

### Task 1: Aprovação opcional

**Files:**
- Modify: `lib/propostas/modelos/catalogo-base.ts` (remover o objeto de seção `"id": "approval"` dos 8 modelos)
- Modify: `lib/propostas/estrutura.ts` (`SECOES_PADRAO`)
- Modify: `app/app/proposals/_components/PainelDeSecoes.tsx` (`adicionarPadrao`)
- Test: testes existentes do catálogo/estrutura e do painel

**Interfaces:**
- Produces: `SECOES_PADRAO` aceita o campo opcional `textoPadrao?: string`; entrada nova `{ id: "aprovacao", titulo: "Aprovação", textoPadrao }` imediatamente antes de `observacoes`.

- [ ] **Step 1: Testes que falham**
  - `catalogo-base`: nenhum modelo tem seção com id `approval` ou título "Aprovação".
  - `estrutura`: `SECOES_PADRAO` contém `{ id: "aprovacao", titulo: "Aprovação" }` com `textoPadrao` não vazio.
  - `PainelDeSecoes`: adicionar "Aprovação" numa proposta sem modelo grava a seção com o `textoPadrao`; com modelo que tenha o mesmo título, o texto do modelo vence.
- [ ] **Step 2: Rodar e ver falhar** — `pnpm vitest run lib/propostas app/app/proposals`
- [ ] **Step 3: Implementar.** `adicionarPadrao` usa `doModelo` → `textoPadrao` → `""`. `textoPadrao` da Aprovação: verifique se o texto de seção livre passa pela troca de `{{variáveis}}` do documento (`lib/propostas/documento/montar-dados.ts`). Se passa, use o texto atual do modelo ("Ao aprovar esta proposta, o cliente declara concordância com escopo, investimento e condições. Cliente: {{client.name}} | Empresa: {{client.company}} | Data: {{approval.date}} | Assinatura: ____________________"); se não passa, use "Ao aprovar esta proposta, o cliente declara concordância com escopo, investimento e condições. Cliente: ____________ | Empresa: ____________ | Data: ___/___/_____ | Assinatura: ____________________".
- [ ] **Step 4: Rodar e ver passar** (mesmo comando; consertar testes antigos que contavam a seção `approval` nos modelos).
- [ ] **Step 5: Commit** `feat(propostas): Aprovação deixa de ser fixa e vira opção do painel`

### Task 2: Ordem do PDF e logo fictícia (Executivo e Minimalista)

**Files:**
- Modify: `lib/propostas/documento/visuais/executivo.tsx`, `lib/propostas/documento/visuais/minimalista.tsx`
- Test: `lib/propostas/documento/pdf-do-documento.test.ts`

**Interfaces:**
- Consumes: `Itens`, `Parcelas`, `TituloDeSecao` já existentes em cada visual; `d.secoes`.

- [ ] **Step 1: Testes que falham** (para cada um dos dois visuais, via `extractPdfText`):
  - Contrato com itens, parcelas e uma seção "OBSERVAÇÕES" com texto "Texto da observação": a ordem dos índices no texto é nome do último item < "DADOS DO PAGAMENTO" < "Texto da observação" < texto da assinatura.
  - O texto contém "SUA LOGO" mesmo quando `d.marca.logoUrl` está preenchido.
  - Proposta sem itens e sem parcelas: não contém "DADOS DO PAGAMENTO" e o texto da seção aparece.
  - Seção com id `investimento`: a tabela de itens aparece uma só vez, antes da seção.
- [ ] **Step 2: Rodar e ver falhar** — `pnpm vitest run lib/propostas/documento`
- [ ] **Step 3: Implementar.** Trocar `blocosDoDocumento(d.secoes).map(...)` por: `<Itens/>` uma vez, depois o bloco de pagamento/condições, depois `d.secoes.map(...)` com a numeração seguindo esta ordem. Substituir o `<Image src={d.marca.logoUrl}>` por um `View` cinza (fundo `#E5E7EB`, texto `#6B7280`) com "SUA LOGO", do mesmo tamanho da logo atual. O nome da empresa ao lado continua.
- [ ] **Step 4: Rodar e ver passar**, inclusive o teste de tabelas longas existente. Regerar amostras em `scratchpad/amostras-proposta-v3/` (executivo e minimalista, proposta e contrato).
- [ ] **Step 5: Commit** `feat(propostas): PDF com serviços e pagamento antes das seções e logo fictícia`
