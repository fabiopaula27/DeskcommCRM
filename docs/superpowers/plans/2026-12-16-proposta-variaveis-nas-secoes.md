# Variáveis nas seções — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** inserir campos do contrato/proposta no texto das seções livres como `{{variável}}`.
**Spec:** docs/superpowers/specs/2026-12-16-proposta-variaveis-nas-secoes-design.md

## Global Constraints
- Caminhos exatos das variáveis e rótulos como na spec; datas DD/MM/AAAA.
- Strings novas com `es` em `lib/i18n/dicionario.ts`; tokens de tema; sem SQL.
- Antes de commitar: image-build tsc (`NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`) com 0 erros.

## Review Focus
- Proposta tipo "proposta" (sem contrato) com `{{contratante.documento}}` no texto: vira pendência, PDF não quebra.
- Salvar uma seção que tem variável mantém `{{…}}` no banco.
- Inserir no meio do texto respeita a posição do cursor.

### Task 1: dados e rótulos
Files: `lib/propostas/documento/montar-dados.ts`, `rotulos-das-variaveis.ts`, `documento-da-proposta.ts` (+ testes). `DadosDaPropostaParaDocumento` ganha `contrato?: unknown` (lido com `lerContrato`). `SecaoDoDocumento` de seção livre ganha `bruto: string`. Conferir que os chamadores leem `contrato` (selects `*`; corrigir os que não).
Tests: dados com contrato → `contratante.documento` = valor, `contrato.inicio` = "02/01/2026"; sem contrato → faltante; seção livre retorna `bruto` com `{{…}}`.

### Task 2: tela
Files: `app/app/proposals/[id]/_components/DocumentoCanvas.tsx` (+ teste), `lib/i18n/dicionario.ts`. Editor usa `bruto ?? body`; botão "Inserir campo" insere no cursor; `Onde` aceita `"contrato"`.
Tests: clicar campo insere `{{contratante.documento}}` na posição do cursor; salvar envia o texto bruto.
