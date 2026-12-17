# Relatório: tipos de conversão + PDF Executivo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** add per-type conversion counts to the Rastreador tab and to the PDF, restyle the whole PDF in the approved "Executivo" design, make the active tab text white, and make Baixar PDF use the dates currently in the fields.

**Architecture:**
- **Task 1:** the pure aggregation + label resolution in `lib/relatorios/rastreador.ts`. The route fetches stage names and Google rules.
- **Task 2:** the UI.
- **Task 3:** the PDF restyle + rastreador section, fed by the same function, plus the Baixar PDF href.

**Tech Stack:** Next.js, React 19, @react-pdf/renderer, Vitest, Supabase admin client.

**Spec:** `docs/superpowers/specs/2026-12-17-relatorio-rastreador-pdf-design.md`

## Global Constraints
- Only `status = 'sent'` is counted.
- Order: count desc, then label asc.
- Types with 0 are omitted.
- Labels are exactly as in the spec table.
- Every query filters `organization_id`.
- No migration.
- pt-BR UI text with Spanish entries in `lib/i18n/dicionario.ts` for every `t()`. The i18n fence's 284 pre-existing missing entries must not grow.
- PDF colors: navy `#0b1638`, Meta `#1d4ed8`, Google `#16a34a`. Light theme always.
- No `console.log`.

## Review Focus
1. A `MetaEtapa:<uuid>` whose stage was deleted, or belongs to another org, shows "Etapa removida" and never leaks another org's stage name. Task 1 test.
2. A Google event with no matching rule falls back to the raw `event_name`. Task 1 test.
3. A period with zero sends: the block shows "Nenhum envio no período." and the PDF section shows the same text, no crash. Task 2 and Task 3 tests.
4. Very long stage names wrap in the PDF instead of overflowing. Task 3: render test with an 80-character label doesn't throw.
5. Baixar PDF with an invalid period (`de` > `ate`) is disabled. Task 2 test.

---

### Task 1: Aggregation by conversion type

**Files:**
- Modify: `lib/relatorios/rastreador.ts`, `lib/relatorios/rastreador.test.ts`, `app/api/v1/reports/rastreador/route.ts`

**Produces:**
- `type TipoDeConversao = { evento: string; rotulo: string; total: number }`
- `DadosDoRastreador` gains `tipos: Record<Plataforma, TipoDeConversao[]>` (only on the available variant).
- `rotuloDoEvento(plataforma: Plataforma, evento: string, ctx: { etapas: Map<string,string>; regrasGoogle: Map<string,string> }): string`
- `resumirRastreador` gains an optional 4th arg `ctx` with the same shape, defaulting to empty maps.
- `carregarRotulosDoRastreador(supabase, orgId): Promise<{ etapas: Map<string,string>; regrasGoogle: Map<string,string> }>`, exported from `lib/relatorios/rastreador-rotulos.ts`:
  - stage names come from `crm_stages` (id → name);
  - labels come from `google_ads_conversion_rules` (event_name → label);
  - both reads filter `organization_id`.

Steps:
- [ ] Write the failing tests:
  - each fixed label from the spec table;
  - `MetaEtapa:<known uuid>` → "Etapa: Orçamento";
  - unknown uuid → "Etapa removida";
  - a Google event with a rule → its label; without a rule → the raw name;
  - counting only `sent`, desc order, zeros omitted, Meta and Google kept separate.
- [ ] Run `pnpm vitest run lib/relatorios/rastreador.test.ts`. Expected: FAIL.
- [ ] Implement. Wire the route to call `carregarRotulosDoRastreador` and pass `ctx`.
- [ ] Run again plus the route's tests. Expected: PASS.
- [ ] Commit `feat(relatorios): tipos de conversão enviados no rastreador`.

### Task 2: Rastreador block, active tab, Baixar PDF dates

**Files:**
- Modify: `app/app/relatorios/_components/AbaRastreador.tsx`, `app/app/relatorios/_components/RelatoriosClient.tsx`, `lib/i18n/dicionario.ts`
- Tests: `AbaRastreador.test.tsx` (create if missing), `RelatoriosClient.test.tsx`

Changes:
- **Block per platform card:** title "Enviados por tipo de conversão", rows of label + bar (width = total / max) + count. The bar is `#1d4ed8` for Meta and `#16a34a` for Google, or the matching theme tokens if they exist. When the list is empty, show "Nenhum envio no período.".
- **Active tab:** replace `data-[state=active]:text-accent-fg` with `data-[state=active]:text-white` and keep `bg-accent`.
- **Baixar PDF href:** build it from the current `de`/`ate` fields through the same `inicioDoDia` conversion. When `periodoInvalido`, render it disabled (no href, `aria-disabled`).

Steps:
- [ ] Write the failing tests:
  - rows render in the given order with their counts;
  - the empty state renders;
  - the active trigger has the class `text-white`;
  - after changing the dates without Aplicar, the PDF link's `from`/`to` reflect the new dates;
  - an invalid period gives a disabled link.
- [ ] Run them. Expected: FAIL.
- [ ] Implement, adding the Spanish entries.
- [ ] Run them plus `tests/unit/i18n-espanhol-cobre-a-tela.test.ts`. Expected: PASS for the new tests, and the i18n count is no higher than 284.
- [ ] Commit `feat(relatorios): bloco de tipos de conversão e aba legível`.

### Task 3: PDF Executivo + Rastreador section

**Files:**
- Modify: `lib/relatorios/pdf.tsx`, `lib/relatorios/pdf.test.ts`, `lib/relatorios/coletar.ts`

Changes:
- **Collector:** `coletarDadosDoPdf` also collects the rastreador data, reusing the route's queries. Extract them to a shared loader if needed, with every query filtered by `organization_id`. It adds `rastreador: DadosDoRastreador | null` to the PDF data.
- **Restyle every section in the approved Executivo design:**
  - navy header band with the brand (from `marcaDaSaida`/the current `sistema`), "Relatório · <empresa>", and the period in light blue;
  - KPI cards with a thin border;
  - section titles with a 3pt colored left bar;
  - tables with light zebra rows;
  - the existing bars chart recolored.
- **New "Rastreador" section:**
  - KPIs: Leads, Com rastreio, Vendas, Conversão;
  - two columns, Meta and Google, each listing type label and count, with "Nenhum envio no período." when empty;
  - labels wrap instead of overflowing.

Steps:
- [ ] Write the failing tests:
  - `gerarPdfDoRelatorio` with rastreador data renders without throwing and yields a valid PDF buffer (starts with `%PDF`);
  - with `rastreador: null`, the section is omitted;
  - an 80-character label doesn't throw;
  - the period text appears in the header. Use whatever the existing pdf test does to inspect content; if content can't be inspected, assert on the React tree before rendering.
- [ ] Run `pnpm vitest run lib/relatorios`. Expected: FAIL.
- [ ] Implement.
- [ ] Run `pnpm vitest run lib/relatorios app/api/v1/reports`. Expected: PASS.
- [ ] Commit `feat(relatorios): pdf executivo com rastreador`.

### Task 4: Final check
- [ ] `.changes/relatorio-rastreador-pdf.md` with `impacto: capacidade_nova` and `secao: adicionado`. Text in pt: the Rastreador shows conversions sent by type, the PDF has a new visual and the Rastreador section, Baixar PDF uses the dates in the fields, and no SQL is needed.
- [ ] Run `pnpm vitest run lib/relatorios app/api/v1/reports app/app/relatorios tests/unit/i18n-espanhol-cobre-a-tela.test.ts`. Expected: exit 0 apart from the known i18n fence.
- [ ] Run eslint on the touched files, `pnpm lint:channels`, and `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`. Expected: 0 errors.
- [ ] Commit.
