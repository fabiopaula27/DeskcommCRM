# Curso público em /curso — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Servir o curso de `treinamento/app/dist` em `/curso`, `/curso/en`, `/curso/es`, público, com nome, logo do login e cor da marca do CRM.

**Architecture:** HTML do curso copiado para `lib/curso/paginas/{pt,en,es}.html` com caminhos já reescritos; estáticos em `public/curso/assets/`. Route handlers leem o HTML e passam por `aplicarMarca(html, marca)` (puro, testado).

**Spec:** `docs/superpowers/specs/2026-11-30-curso-publico-design.md`

## Global Constraints
- Público sem login: regex em `lib/auth/public-paths.ts` ancorada: `/^\/curso(\/(en|es))?\/?$/` e `/^\/curso\/assets\//`.
- Marca: `marcaDaSaida(null)` (nome, accent) e `logoDoLogin()` (prioridade) → `logoUrl` da marca → nome em texto. Nunca lança.
- HTML de resposta: `content-type: text/html; charset=utf-8`, `cache-control: public, max-age=300`.

## Review Focus
- Nome da marca com `<`/`&` → escapado no HTML.
- URL da logo com aspas → escapada no atributo.
- Accent inválido (não `#hex`) → mantém as cores do curso.
- Falha ao ler marca/logo → página sai com "SOLUTCRM" padrão do produto, 200.

---

### Task 1: Arquivos do curso
**Files:** Create `lib/curso/paginas/pt.html`, `en.html`, `es.html` (de `dist/curso.html`, `dist/en/course.html`, `dist/es/curso.html`); `public/curso/assets/**` (de `dist/assets`).
- [ ] Reescrever no HTML: `/assets/` → `/curso/assets/`; `href="/en/course/"` → `/curso/en`; `href="/es/curso/"` → `/curso/es`; `href="/"` → `/curso` (pt), `/curso/en` (en), `/curso/es` (es). Mesmo para `url(/assets/` no CSS.
- [ ] Commit.

### Task 2: `aplicarMarca` + rotas
**Files:** Create `lib/curso/marca.ts` (+ test), `app/curso/route.ts`, `app/curso/en/route.ts`, `app/curso/es/route.ts`, `lib/curso/servir.ts`; Modify `lib/auth/public-paths.ts`.

**Produces:** `aplicarMarca(html: string, marca: { nome: string; logoUrl: string | null; accent: string | null }): string`.
- [ ] Testes: troca `AtendeMax`/`DeskComm`/`Deskcomm` pelo nome (escapado); com logo, o `<span class="brand-mark">A</span><span class="brand-name">…</span>` vira `<img class="brand-logo" src=… alt=nome>`; sem logo, só troca o nome e tira o selo "A"; accent `#hex` injeta `<style>:root{--accent:X;--green:X}</style>` antes de `</head>`; accent inválido não injeta; `public-paths` aceita `/curso`, `/curso/en`, `/curso/assets/app.js` e recusa `/curso/x`.
- [ ] `servirCurso(idioma)` lê o arquivo (fs, cache em memória), busca marca com try/catch → padrão `{nome:"SOLUTCRM", logoUrl:null, accent:null}`.
- [ ] tsc, testes, build local de uma rota; commit; merge; push.
