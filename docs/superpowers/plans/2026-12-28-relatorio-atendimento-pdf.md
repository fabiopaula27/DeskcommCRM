# PDF do Relatório de atendimento — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** botão "Baixar PDF" no Relatório de atendimento que gera um PDF no visual Executivo, com escolha de abas.
**Architecture:** rota GET nova gera o PDF no servidor com `@react-pdf/renderer`, reaproveitando cores/estilos/gráficos do PDF de Relatórios; cliente abre janela de abas e baixa o blob.
**Tech Stack:** Next.js 16 route handler, @react-pdf/renderer, Zod, Vitest/RTL.
**Spec:** docs/superpowers/specs/2026-12-28-relatorio-atendimento-pdf-design.md

## Global Constraints
- Sem migration. Sem `console.log`. Textos de UI via `t("literal")` + entrada `es` em `lib/i18n/dicionario.ts`.
- Admin client SEMPRE filtrado pelo `organization_id` da sessão (`lerContextoV2`), nunca da query.
- Abas: `visao_geral`, `atendentes`, `canais`, `sugestoes` (nesta ordem). Query `abas` ausente ou `todas` = todas; vazia/desconhecida/`todas` combinada = 422 `validation_failed`.
- Resposta: `content-type: application/pdf`, `content-disposition: attachment; filename="Relatorio-de-atendimento-<de>-a-<ate>.pdf"` (datas `YYYY-MM-DD` no fuso da org), `cache-control: no-store`, `x-request-id`.
- Visual: o mesmo `COR`/faixa escura/cartões/`Linha`/`Rosca` de `lib/relatorios/pdf.tsx` e `lib/relatorios/pdf-graficos.tsx` (exporte o que precisar; não duplique as cores). Tema claro.
- Logo: `dadosDaEmpresa(admin, orgId)` → `baixarLogoParaPdf(e.logoDocumentos ?? e.marca.logoDarkUrl ?? e.marca.logoUrl).catch(() => null)`; sem logo → nome da empresa.
- Sugestões: lê a última linha de `service_report_suggestions` com o mesmo período+filtros (mesma chave que o GET de `app/api/v1/reports/atendimento-v2/sugestoes/route.ts` — extraia `filtrosGravaveis` para `lib/relatorio-atendimento/` e reuse nos dois). NUNCA chama IA. Sem linha (ou tabela inexistente) → texto "Ainda não geradas para este período".
- Falha de geração → 500 `internal_error` "Não consegui gerar o PDF agora." + `logger.error`.

## Review Focus
- Período sem nenhum dado (KPIs null/0, listas vazias) → PDF gera sem quebrar, com "—"/"Sem dados".
- Celular (linha `user_id` null, `origem` 'celular') aparece como "Celular (sem atendente)" e por último.
- Nome de atendente/sugestão com acentos e texto longo não estoura a página (wrap).
- Usuário `agent` (abaixo de manager) → 403 do `lerContextoV2`, sem gerar nada.
- Clique duplo em Gerar PDF → um download só (botão desabilitado enquanto gera).

---

### Task 1: Gerador e rota do PDF

**Files:**
- Create: `lib/relatorio-atendimento/pdf.tsx`, `lib/relatorio-atendimento/pdf.test.ts`, `lib/relatorio-atendimento/abas-do-pdf.ts`, `app/api/v1/reports/atendimento-v2/pdf/route.ts`
- Modify: `lib/relatorios/pdf.tsx` (exportar COR/estilos/helpers reaproveitáveis), `app/api/v1/reports/atendimento-v2/sugestoes/route.ts` (usar `filtrosGravaveis` extraído)
**Interfaces (Produces):**
- `abas-do-pdf.ts`: `ABAS_DO_PDF_ATENDIMENTO = ["visao_geral","atendentes","canais","sugestoes"] as const`, `type AbaDoPdfAtendimento`, `ROTULO_DA_ABA_ATENDIMENTO` = {Visão geral, Atendentes, Canais, Sugestões de melhoria}, `lerAbasDoAtendimento(valor: string|null)` (mesma semântica de `lerAbasDaQuery`), `nomeDoArquivoDoAtendimento(de, ate)`.
- `pdf.tsx`: `type DadosDoPdfAtendimento = { abas; periodo:{de,ate}; filtrosTexto: string; visaoGeral; anterior; atendentes; canais; estrelas; sugestoes: ItemSugestao[] | null }` (tipos derivados do que `consultarBloco` devolve) e `gerarPdfDoAtendimento(d, { empresa, logo, geradoEm, tz }): Promise<Buffer>`; `coletarDadosDoPdfAtendimento(ctx: ContextoV2, abas)`.
- Rota GET `/api/v1/reports/atendimento-v2/pdf?from&to&canal&user_id&setor_id&abas`.

- [ ] Testes (vitest, `lib/relatorio-atendimento/pdf.test.ts`): `lerAbasDoAtendimento` (null/todas→4; "canais"→["canais"]; ""→erro; "x"→erro; "todas,canais"→erro); `gerarPdfDoAtendimento` com dados vazios devolve Buffer começando com `%PDF`; com só `["sugestoes"]` e `sugestoes:null` gera sem erro; `nomeDoArquivoDoAtendimento("2026-12-22","2026-12-28")` = `Relatorio-de-atendimento-2026-12-22-a-2026-12-28.pdf`. Rode e veja falhar.
- [ ] Implemente; rode `pnpm vitest run lib/relatorio-atendimento lib/relatorios app/api/v1/reports` → verde.
- [ ] `pnpm exec tsc --noEmit -p tsconfig.json` → 0. Commit.

### Task 2: Botão e janela na tela

**Files:**
- Modify: `app/app/relatorio-de-atendimento/_components/BarraDeFiltros.tsx` (ou o client da página; botão ao lado de Aplicar), i18n
- Create: `app/app/relatorio-de-atendimento/_components/BaixarPdfDoAtendimento.tsx` + `.test.tsx`
**Interfaces (Consumes):** Task 1 `ABAS_DO_PDF_ATENDIMENTO`, `ROTULO_DA_ABA_ATENDIMENTO`, rota GET.
- Janela igual à de Relatórios (`app/app/relatorios/_components/EscolhaDeAbas.tsx` + o Dialog de `RelatoriosClient.tsx`): "Todas as abas" marcada por padrão e trava as outras; nenhuma marcada → "Gerar PDF" desabilitado; gerando → botão desabilitado com "Gerando…"; baixa via `fetch` → blob → `<a download>` com o filename do header; erro → mensagem na janela. Usa os filtros APLICADOS.
- [ ] Testes RTL: abre a janela; Todas trava; desmarcar tudo desabilita; clica Gerar → fetch chamado com `abas=todas` e os filtros; com uma aba → `abas=canais`. Veja falhar, implemente, verde.
- [ ] `pnpm vitest run app/app/relatorio-de-atendimento` verde; tsc 0; `.changes/relatorio-atendimento-pdf.md` (efeito `capacidade_nova`, mesmo formato dos outros fragmentos). Commit.
