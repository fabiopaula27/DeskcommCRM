# Curso SOLUTCRM · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Curso em imagens (Ler + Simular, todos os módulos) com marca SOLUTCRM, servido em `/curso` dentro do CRM.

**Architecture:** O gerador existente (`curso/`) fotografa o app real rodando localmente com seed de demonstração e monta um HTML completo; a saída é copiada para `public/curso/` e sai no deploy normal. Um item de menu aponta para lá.

**Tech Stack:** tsx, Playwright (chromium), Supabase local (pg15 + baseline.sql), Next 16 `build`/`start`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-curso-solutcrm-design.md`

## Global Constraints
- Texto visível do curso: "SOLUTCRM", nunca "DeskComm"/"Deskcomm".
- Só pt-BR. Só dados do seed de demonstração nas fotos.
- Montagem com `CURSO_BASE="/curso/"` (documento HTML completo).
- `/curso` exige login (proxy); JPGs passam sem sessão (aceito).
- Se `public/curso/` passar de ~150 MB, parar e reavaliar com o dono.

## Review Focus
- Usuário deslogado abre `/curso` → vai para o login e volta ao curso (`next=/curso`).
- Lição cujo alvo sumiu no fork → captura reporta o passo; não pode sair foto sem destaque.
- Link do menu "Curso" em nova aba não quebra a navegação do app (`target="_blank"`).
- Busca do curso acha lições pelo nome novo ("Home").
- Caminho das fotos com `CURSO_BASE` resolve em produção (`/curso/capturas/...`).

---

### Task 1: Marca SOLUTCRM nas fontes do curso

**Files:** Modify `curso/montar.ts`, `curso/semear-demonstracao.ts`, `curso/exportar-capturas.ts`, `curso/licoes/*.json` (as que citam a marca); Test `curso/marca.test.ts` (novo).

- [ ] Step 1: teste `curso/marca.test.ts` — "nenhuma lição nem o montador cita DeskComm": varre `curso/licoes/*.json` e `curso/montar.ts`, `expect(ocorrencias).toEqual([])` para `/deskcomm/i`.
- [ ] Step 2: `npx vitest run curso/marca.test.ts` → FAIL.
- [ ] Step 3: trocar o texto; no seed, `platform_branding` com nome "SOLUTCRM" (e logo/cor do fork se houver no `.env`).
- [ ] Step 4: → PASS. Commit `feat(curso): marca SOLUTCRM`.

### Task 2: Ambiente de foto local

**Files:** nenhum versionado (scratchpad / `.env.local` do usuário).

- [ ] Step 1: Supabase local pg15 com `supabase/baseline.sql` + `scripts/bootstrap-owner.ts`.
- [ ] Step 2: `pnpm build && pnpm start -p 3460` (nunca `next dev`).
- [ ] Step 3: `pnpm exec tsx curso/semear-demonstracao.ts` → gera `curso/saida/contas.json`.
- [ ] Step 4: abrir `http://127.0.0.1:3460/app` logado com a conta do seed e ver "SOLUTCRM" na casca. Prova: screenshot.

### Task 3: Lições que não batem com o fork + lição da Home

**Files:** Modify `curso/licoes/*.json` conforme quebra; Create `curso/licoes/home.json`.

- [ ] Step 1: `npx vitest run curso` e `CURSO_URL=http://127.0.0.1:3460 pnpm curso:capturar` → lista de passos quebrados.
- [ ] Step 2: corrigir alvo/texto de cada passo quebrado (o seletor do fork real).
- [ ] Step 3: `home.json` (tela `/app/home`, 1 lição, 3 passos: saudação, números do mês, gráfico).
- [ ] Step 4: `npx vitest run curso` → só falhas fora do curso; captura sem passo faltando. Commit `fix(curso): lições alinhadas ao SOLUTCRM`.

### Task 4: Captura completa e montagem

- [ ] Step 1: `CURSO_URL=… CURSO_ANTES_DA_LICAO="pnpm exec tsx curso/semear-demonstracao.ts" pnpm curso:capturar` → exit 0.
- [ ] Step 2: `CURSO_BASE="/curso/" pnpm curso:montar` → `curso/saida/index.html`.
- [ ] Step 3: abrir o HTML local, conferir Ler e Simular de 3 módulos (Inbox, Home, Funis). Screenshot.

### Task 5: Servir em /curso e porta no menu

**Files:** Create `public/curso/**` (cópia da saída); Modify `lib/navigation/catalogo.ts` (item `{ href: "/curso", label: "Curso", group: "organizacao", icon: "GraduationCap" }`), `lib/navigation/registry.ts` (ícone), `lib/i18n/dicionario.ts` (es), Sidebar se precisar de `target="_blank"` para href fora de `/app`.

- [ ] Step 1: copiar `curso/saida/{index.html,capturas}` → `public/curso/`; medir tamanho (`du -sh`).
- [ ] Step 2: rota: `/curso` → `public/curso/index.html` (rewrite em `next.config` `{source:"/curso",destination:"/curso/index.html"}`).
- [ ] Step 3: item de menu + testes de navegação (`tests/unit/navegacao-completude.test.ts`, `interface-por-empresa`, `i18n-catalogo-do-menu`) ajustados → PASS.
- [ ] Step 4: `pnpm start` local: deslogado em `/curso` → login; logado → curso abre; menu "Curso" abre em nova aba.
- [ ] Step 5: typecheck + lint nos caminhos tocados; commit `feat(curso): curso SOLUTCRM em /curso`; push.
