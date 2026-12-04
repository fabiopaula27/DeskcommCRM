# Home — painel de abertura · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Página `/app/home` com painel comercial, primeira do menu e destino pós-login.

**Architecture:** Server Component lê `crm_leads` (filtrado por org e, para agent/viewer, por `owner_user_id`), uma função pura agrega tudo num objeto `ResumoDaHome`, e um Client Component desenha com recharts.

**Tech Stack:** Next.js 16 App Router, React 19, recharts 3, lucide-react, Tailwind 4 tokens, vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-home-painel-design.md`

## Global Constraints
- Sempre `.eq("organization_id", org.organization_id)`; agent/viewer também `.eq("owner_user_id", user.id)`.
- Saudação: `display_name` da org (Admin › Empresas).
- Fuso: `org.timezone ?? "America/Sao_Paulo"`; moeda `org.currency ?? "BRL"`.
- Textos via `traduzir`/`useT`; sem `console.log`; tokens de cor do `globals.css`.
- Limite de leitura: 20 000 linhas; acima disso, aviso "números parciais".

## Review Focus
- Organização sem nenhum lead → todos os cartões em 0, sem divisão por zero (taxa "0%").
- Ganho com `value_cents` nulo → conta como venda, soma 0 na receita.
- Ganho com `closed_at` nulo → usa `updated_at` como data de fechamento.
- Lead criado 23:30 no fuso da org (02:30 UTC do dia seguinte) → conta no dia/mês local.
- `source` vazio/desconhecido → fatia "Outros".

---

### Task 1: Agregação pura

**Files:**
- Create: `lib/home/resumo.ts`
- Test: `lib/home/resumo.test.ts`

**Interfaces:**
- Produces:
  `type LeadDaHome = { created_at: string; status: string; closed_at: string|null; updated_at: string; value_cents: number|null; source: string|null }`
  `type ResumoDaHome = { totalLeads; leadsHoje; leadsMes; vendasMes; receitaMesCents; abertos; taxaConversao /*0..1, ganhos÷total*/; totalGanhos; serie30d: {chave:string; leads:number; vendas:number; receitaCents:number}[] /*30 itens*/; serie12m: idem /*12 itens, chave "YYYY-MM"*/; canais30d: {source:string; total:number}[] /*desc*/ }`
  `function resumirHome(leads: LeadDaHome[], agora: Date, fuso: string): ResumoDaHome`

- [ ] Step 1: testes — vazio (tudo 0, séries com 30/12 itens zerados); ganho no mês soma receita e vendas; ganho com value nulo; closed_at nulo usa updated_at; borda de fuso 23:30 BRT; source nulo → "outros"; `abertos` = status `open`.
- [ ] Step 2: `pnpm vitest run lib/home/resumo.test.ts` → FAIL.
- [ ] Step 3: implementar (datas locais via `Intl.DateTimeFormat(..., {timeZone})` formatando `YYYY-MM-DD`).
- [ ] Step 4: rodar → PASS. Step 5: commit.

### Task 2: Rota, página e menu

**Files:**
- Create: `app/app/home/page.tsx` (server), `app/app/home/_components/PainelDaHome.tsx` (client)
- Modify: `lib/navigation/catalogo.ts` (item Home antes do Inbox, grupo `atendimento`, `sidebar: true`, icon `House`), `lib/navigation/interface.ts:218` (`homeDaInterface` prefere `/app/home`, depois `/app/inbox`), `app/auth/callback/route.test.ts` (destino esperado `/app/home`)

**Interfaces:**
- Consumes: `resumirHome`, `ResumoDaHome` (Task 1).
- Produces: `<PainelDaHome resumo nomeEmpresa moeda dataHoje escopo:"meus"|"empresa" parcial:boolean />`.

- [ ] Step 1: ajustar testes de `homeDaInterface` e do callback para `/app/home`; rodar → FAIL.
- [ ] Step 2: catálogo + `homeDaInterface`; rodar navegação/callback/cercas → PASS.
- [ ] Step 3: página server: `requireAuth`, `resolveActiveOrg`, select das 6 colunas, `resumirHome`, render.
- [ ] Step 4: painel client com `frontend-design`: cabeçalho (data, "Olá, {empresa}", botões Leads `/app/leads` e Abrir funil `/app/kanban`), 4 cartões, gráfico de área com abas Receita/Vendas/Leads × 30d/12m, resumo com taxa, barras 12m, rosca de canais; estados vazios com ação.
- [ ] Step 5: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` (exit 0). Commit e push.
