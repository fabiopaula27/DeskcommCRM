# PDF do Relatório por abas: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O PDF do Relatório passa a ter só as abas escolhidas (no botão e no agendamento), em formato "Relatório Gerencial", com resumo comparado ao período anterior e gráficos.

**Architecture:**
- Um vocabulário de abas, `lib/relatorios/abas.ts`, é compartilhado por rota, coleta, PDF, agendamento e tela.
- `coletarDadosDoPdf` só busca as seções pedidas e monta o resumo atual e anterior.
- `gerarPdfDoRelatorio` desenha as seções pedidas e os gráficos com SVG do @react-pdf.
- O agendamento grava `abas` (null quer dizer todas).

**Tech Stack:** Next.js route handlers, Zod, @react-pdf/renderer (Svg/Path/Circle), Vitest, React Testing Library, Postgres migration e apêndice no baseline.

**Spec:** `docs/superpowers/specs/2026-12-18-pdf-por-abas-design.md`

## Global Constraints
- Chaves de aba, nesta ordem: `atendimento, templates, leads, metas, funil, rastreador, ia`. "Envio agendado" nunca entra.
- `abas` null ou ausente quer dizer todas, inclusive seções futuras.
- Rota: `abas=todas` combinado com outras chaves dá 422. Chave desconhecida dá 422. Lista vazia dá 422.
- Arquivo: `<Marca>_Relatorio_DD-MM-AAAA_a_DD-MM-AAAA.pdf`, onde `<Marca>` é `marcaDaSaida().nome` sem espaços nem caracteres fora de `[A-Za-z0-9]`. A mesma ajuda serve à rota e ao agendado.
- Cabeçalho:
  - a faixa navy `#0b1638` continua;
  - logo: `logoDarkUrl ?? logoUrl`, via `baixarLogoParaPdf`. Sem logo, ou se o download falhar, sai o nome da marca em texto;
  - título "Relatório Gerencial · <empresa>";
  - período analisado;
  - "Gerado em dd/mm/aaaa às hh:mm", no fuso da organização.
- Resumo: cartões Conversas, Leads, Vendas e Receita, sempre presentes.
  - Comparação: "▲ 12% vs período anterior", "▼ 5% vs período anterior", "igual ao período anterior", ou "sem base" quando o anterior é 0.
  - Quando a consulta do cartão falha, o valor é "indisponível".
- Rodapé em toda página: `<Marca> · Relatório gerado automaticamente pelo sistema · Gerado em dd/mm/aaaa · página X de Y`.
- Seção pedida e vazia: "Nenhum dado no período". Seção cuja consulta falhou: "Não foi possível carregar esta seção".
- Período anterior: o intervalo `[from - (to - from), from)`.
- Migration `20261218120000_9128_relatorio_abas.sql`:
  - `add column if not exists abas text[]`;
  - CHECK `report_schedules_abas_validas`: `abas is null or (cardinality(abas) > 0 and abas <@ array['atendimento','templates','leads','metas','funil','rastreador','ia']::text[])`;
  - linha `-- manifest:`;
  - mesmo bloco idempotente no fim do `supabase/baseline.sql`, rotulado `-- ---- report_schedules.abas (migration 9128) ----`.
- Sem biblioteca nova. Sem `console.log`. Os textos novos de tela usam `t()` e têm entrada em espanhol, no mesmo arquivo de mensagens que `"Baixar PDF"` já usa.
- PDF com o corpo branco. A paleta `COR` que já existe em `lib/relatorios/pdf.tsx` continua.

## Review Focus
- O período anterior cruza a virada do mês ou do horário de verão: o intervalo anterior precisa ter exatamente o mesmo tamanho em ms. Teste na Task 2.
- A logo é inválida ou está fora do ar: o PDF sai com o nome da marca, nunca com 500. Teste na Task 3.
- O nome da marca tem acento ou espaço ("Gestor da Web"): o arquivo sai `GestordaWeb_Relatorio_…`. Teste na Task 1.
- A rota de PDF responde com erro: a tela mostra a mensagem num aviso e não baixa `.json`. Teste na Task 5.
- Um agendamento antigo, com `abas` null: o cron gera todas as seções. Teste na Task 4.

---

### Task 1: Vocabulário de abas e nome do arquivo

**Files:**
- Create: `lib/relatorios/abas.ts`
- Test: `lib/relatorios/abas.test.ts`

**Interfaces:**
- Produces:
  - `export const ABAS_DO_PDF = ["atendimento","templates","leads","metas","funil","rastreador","ia"] as const;`
  - `export type AbaDoPdf = (typeof ABAS_DO_PDF)[number];`
  - `export const ROTULO_DA_ABA: Record<AbaDoPdf, string>`, com os valores "Atendimento", "Templates Oficiais", "Leads & Vendas", "Metas & Produtos", "Funil", "Rastreador" e "Consumo de IA";
  - `export function lerAbasDaQuery(valor: string | null): { ok: true; abas: AbaDoPdf[] } | { ok: false; mensagem: string }`. Null, ou `"todas"`, dá todas. Valores separados por vírgula, sem duplicatas, na ordem de `ABAS_DO_PDF`;
  - `export const abasSchema = z.array(z.enum(ABAS_DO_PDF)).min(1).nullable();`
  - `export function nomeDoArquivoDoRelatorio(marca: string, de: string, ate: string): string`, onde `de` e `ate` vêm como `AAAA-MM-DD`.

- [ ] **Step 1: Write the failing test**
```ts
expect(lerAbasDaQuery(null)).toEqual({ ok: true, abas: [...ABAS_DO_PDF] });
expect(lerAbasDaQuery("todas")).toEqual({ ok: true, abas: [...ABAS_DO_PDF] });
expect(lerAbasDaQuery("ia,atendimento,ia")).toEqual({ ok: true, abas: ["atendimento", "ia"] });
expect(lerAbasDaQuery("todas,ia").ok).toBe(false);
expect(lerAbasDaQuery("xpto").ok).toBe(false);
expect(lerAbasDaQuery("").ok).toBe(false);
expect(abasSchema.safeParse([]).success).toBe(false);
expect(abasSchema.safeParse(null).success).toBe(true);
expect(nomeDoArquivoDoRelatorio("SOLUTCRM", "2026-12-01", "2026-12-18")).toBe("SOLUTCRM_Relatorio_01-12-2026_a_18-12-2026.pdf");
expect(nomeDoArquivoDoRelatorio("Gestor da Wéb", "2026-12-01", "2026-12-01")).toBe("GestordaWeb_Relatorio_01-12-2026_a_01-12-2026.pdf");
expect(nomeDoArquivoDoRelatorio("", "2026-12-01", "2026-12-01")).toBe("Relatorio_01-12-2026_a_01-12-2026.pdf");
```
- [ ] **Step 2:** Run `pnpm vitest run lib/relatorios/abas.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `lib/relatorios/abas.ts`. Remove acentos com NFD e depois descarte `[^A-Za-z0-9]`.
- [ ] **Step 4:** Run the test again. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(relatorios): vocabulario de abas do pdf`.

### Task 2: Coleta por abas, com resumo e período anterior

**Files:**
- Modify: `lib/relatorios/coletar.ts`
- Test: `lib/relatorios/coletar-abas.test.ts`, mais os ajustes em `lib/relatorios/pdf.test.ts` e `lib/relatorios/nomeador.test.ts` se a assinatura mudar

**Interfaces:**
- Consumes: `AbaDoPdf`, `ABAS_DO_PDF` (Task 1).
- Produces:
  - `DadosDoPdf` ganha estes campos:
    - `abas: AbaDoPdf[]`
    - `resumo: { conversas: Cartao; leads: Cartao; vendas: Cartao; receita_cents: Cartao }`, com `type Cartao = { atual: number | null; anterior: number | null }`, onde null quer dizer que a consulta falhou;
  - `export function periodoAnterior(from: Date, to: Date): { from: Date; to: Date }`;
  - `coletarDadosDoPdf(supabase, args, nomear, rastrear?, abas: AbaDoPdf[] = [...ABAS_DO_PDF])`, o 5º parâmetro com padrão "todas";
  - uma seção fora de `abas` vem `null` e a sua RPC **não** é chamada;
  - o resumo sempre chama `fn_relatorio_atendimento` e `fn_relatorio_leads` para o período atual, que é reaproveitado quando a seção foi pedida, e as mesmas duas para o período anterior;
  - os campos do resumo: conversas = `conversas_resumo.total`, leads = `leads_total`, vendas = `vendas_total`, receita = `receita_cents`.

- [ ] **Step 1: Write the failing tests**
```ts
// periodoAnterior
const a = periodoAnterior(new Date("2026-12-01T03:00:00Z"), new Date("2026-12-19T03:00:00Z"));
expect(a).toEqual({ from: new Date("2026-11-13T03:00:00Z"), to: new Date("2026-12-01T03:00:00Z") });
// só as abas pedidas: com abas=["ia"], nenhuma rpc de funil/metas/produtos/templates é chamada
expect(rpc.mock.calls.map((c) => c[0])).not.toContain("fn_relatorio_funil");
expect(d.funil).toBeNull(); expect(d.atendimento).toBeNull(); expect(d.abas).toEqual(["ia"]);
// resumo sempre presente, com atual e anterior (rpc responde valores distintos conforme p_from)
expect(d.resumo.leads).toEqual({ atual: 7, anterior: 4 });
// falha da rpc de leads → cartão null
expect(d.resumo.vendas).toEqual({ atual: null, anterior: null });
// rastreador não pedido → rastrear não é chamado
expect(rastrear).not.toHaveBeenCalled();
```
Use the thenable rpc mock that `lib/relatorios/nomeador.test.ts` already has (`then` only, no `.catch`).
- [ ] **Step 2:** Run `pnpm vitest run lib/relatorios/coletar-abas.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it in `coletar.ts`. Keep `chamar` thenable-safe, as it is today.
- [ ] **Step 4:** Run `pnpm vitest run lib/relatorios`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(relatorios): coleta do pdf por abas com periodo anterior`.

### Task 3: PDF "Relatório Gerencial", com seções escolhidas e gráficos

**Files:**
- Modify: `lib/relatorios/pdf.tsx`
- Create: `lib/relatorios/pdf-graficos.tsx` (Linha, Rosca e BarraDeMeta em SVG do @react-pdf)
- Test: `lib/relatorios/pdf.test.ts`

**Interfaces:**
- Consumes: `DadosDoPdf` with `abas` and `resumo` (Task 2); `ROTULO_DA_ABA` (Task 1).
- Produces:
  - `type Opcoes = { empresa: string; sistema: string; moeda: string; logo: string | null; geradoEm: Date; tz: string }`, onde `logo` é um data URI já baixado (ou null);
  - `gerarPdfDoRelatorio(dados, opcoes): Promise<Buffer>`;
  - `montarRelatorio(dados, opcoes)`;
  - `export function variacao(atual: number | null, anterior: number | null): string`, que devolve as frases das Global Constraints e "indisponível" quando `atual` é null.

- [ ] **Step 1: Write the failing tests** (in `pdf.test.ts`, using the `textos()` helper that's already there)
```ts
expect(variacao(112, 100)).toBe("▲ 12% vs período anterior");
expect(variacao(95, 100)).toBe("▼ 5% vs período anterior");
expect(variacao(5, 5)).toBe("igual ao período anterior");
expect(variacao(5, 0)).toBe("sem base");
expect(variacao(null, 3)).toBe("indisponível");
// só abas pedidas
const t = textos(montarRelatorio({ ...cheio, abas: ["ia"], atendimento: null }, op)).join("|");
expect(t).toContain("Relatório Gerencial · Empresa Teste");
expect(t).toContain("Consumo de IA"); expect(t).not.toContain("Funil");
expect(t).toMatch(/Gerado em \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}/);
// seção pedida que falhou
expect(textos(montarRelatorio({ ...cheio, abas: ["funil"], funil: null }, op)).join("|")).toContain("Não foi possível carregar esta seção");
// seção pedida e vazia
expect(textos(montarRelatorio({ ...cheio, abas: ["funil"], funil: { funis: [] } }, op)).join("|")).toContain("Nenhum dado no período");
// PDF válido com logo inválida (data URI corrompida) e com todos os gráficos
const buf = await gerarPdfDoRelatorio(cheio, { ...op, logo: "data:image/png;base64,AAAA" });
expect(buf.subarray(0, 4).toString()).toBe("%PDF");
```
`cheio` is a fixture with every section filled, with 17 days in `por_dia`, two `canais` and a `resumo`. `op` includes `logo: null, geradoEm: new Date("2026-12-18T13:05:00Z"), tz: "America/Sao_Paulo"`.
- [ ] **Step 2:** Run `pnpm vitest run lib/relatorios/pdf.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement it. Pin these choices:
  - **Cartões do resumo:** desenhe-os antes das seções.
  - **Seções:** mantenha a ordem de `ABAS_DO_PDF`, cada uma titulada por `ROTULO_DA_ABA`.
  - **Atendimento:** use a linha (`por_dia`) e a rosca (`canais`), substituindo as barras atuais.
  - **Leads & Vendas:** use a linha de `por_dia`.
  - **Metas:** use a barra de meta x realizado quando `alvo > 0`.
  - **Templates e IA:** passam a ser seções separadas, cada uma só com os seus cartões.
  - **Logo:** se o `<Image>` da logo falhar ao renderizar, o PDF não pode quebrar. Valide o data URI antes, conferindo o prefixo `data:image/(png|jpeg);base64,` e um mínimo de 100 caracteres. Fora disso, use o nome em texto.
- [ ] **Step 4:** Run `pnpm vitest run lib/relatorios`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(relatorios): pdf gerencial com abas escolhidas e graficos`.

### Task 4: Rota, agendamento, migration e cron

**Files:**
- Create: `supabase/migrations/20261218120000_9128_relatorio_abas.sql`
- Modify:
  - `supabase/baseline.sql` (apêndice);
  - `app/api/v1/reports/pdf/route.ts`;
  - `app/api/v1/reports/schedule/route.ts`;
  - `app/api/v1/cron/report-schedules/route.ts`;
  - `lib/relatorios/envio-real.ts`;
  - `lib/relatorios/envio.ts`.
- Test:
  - `app/api/v1/reports/pdf/route.test.ts` (crie se não existir, seguindo o padrão das rotas irmãs);
  - os testes existentes de schedule, envio e cron.

**Interfaces:**
- Consumes: `lerAbasDaQuery`, `abasSchema`, `nomeDoArquivoDoRelatorio` (Task 1); the new `coletarDadosDoPdf` and `gerarPdfDoRelatorio` (Tasks 2 and 3).
- Produces:
  - na rota de PDF:
    - `GET /api/v1/reports/pdf?from&to&abas=`, que dá 422 `validation_failed` quando `lerAbasDaQuery` não fica `ok`;
    - o `content-disposition` usa `nomeDoArquivoDoRelatorio(marca.nome, de, ate)`;
    - a logo vem de `baixarLogoParaPdf(marca.logoDarkUrl ?? marca.logoUrl)`, envolvida para que uma falha vire null;
  - no agendamento: o GET devolve `abas`, o PUT aceita `abas: abasSchema` e o grava, e a auditoria leva `abas` nos metadados;
  - no cron: inclui `abas` no select e o repassa a `depsReais(admin, { …, abas })`;
  - em `DepsDoEnvio.gerarPdf(periodo)`, nada muda: `depsReais` fecha `abas`, e null vira todas;
  - em `envio.ts`, o anexo usa `nomeDoArquivoDoRelatorio(marca.nome, periodo.de, periodo.ate)`.

- [ ] **Step 1: Write the failing tests**
  - rota: `abas=xpto` → 422; sem `abas` → 200, `content-type: application/pdf`, `content-disposition` contendo `SOLUTCRM_Relatorio_`;
  - schedule: PUT com `abas: []` → 422; com `abas: ["ia"]`, o upsert recebe `abas: ["ia"]`; GET inclui `abas`;
  - cron: com uma linha `abas: null`, `depsReais` recebe `abas: null`; com `["funil"]`, recebe `["funil"]`;
  - envio: o anexo se chama `SOLUTCRM_Relatorio_DD-MM-AAAA_a_DD-MM-AAAA.pdf`.
- [ ] **Step 2:** Run `pnpm vitest run app/api/v1/reports app/api/v1/cron/report-schedules lib/relatorios`. Expected: FAIL.
- [ ] **Step 3:** Implement the code, the migration (with a `-- manifest:` line explaining that `abas` holds the scheduled PDF's tabs and null means all) and the identical idempotent block in the baseline: `alter table … add column if not exists`, then `do $$ … if not exists (select 1 from pg_constraint where conname='report_schedules_abas_validas') then alter table … add constraint … end if; $$`.
- [ ] **Step 4:** Run the same command, plus `pnpm vitest run tests/unit/manifest-x-migrations.test.ts`. Expected: PASS. The known failures with 9110–9118 predate this work; only 9128 must not appear in them.
- [ ] **Step 5:** Commit: `feat(relatorios): abas no pdf e no agendamento (migration 9128)`.

### Task 5: Tela com a janela de abas, "Gerando…", o aviso e o fragmento

**Files:**
- Create: `app/app/relatorios/_components/EscolhaDeAbas.tsx` (as caixas, com "Todas as abas" travando as outras)
- Modify:
  - `app/app/relatorios/_components/RelatoriosClient.tsx` (o botão abre um Dialog do shadcn com a `EscolhaDeAbas` e o botão "Gerar PDF");
  - `app/app/relatorios/_components/AbaEnvioAgendado.tsx` (a mesma `EscolhaDeAbas`, gravando `abas`);
  - o arquivo de mensagens em espanhol.
- Create: `.changes/pdf-por-abas.md` com o formato `impacto: capacidade_nova`, `secao: adicionado`, título e corpo, e "Requer migration 9128."
- Test:
  - `app/app/relatorios/_components/EscolhaDeAbas.test.tsx`;
  - `RelatoriosClient.test.tsx`;
  - `AbaEnvioAgendado.test.tsx`.

**Interfaces:**
- Consumes: `ABAS_DO_PDF`, `ROTULO_DA_ABA`, `AbaDoPdf` (Task 1); the API from Task 4.
- Produces:
  - `export function EscolhaDeAbas(p: { valor: AbaDoPdf[] | null; onChange: (v: AbaDoPdf[] | null) => void })`, onde null quer dizer "Todas as abas".

- [ ] **Step 1: Write the failing tests**
  - na `EscolhaDeAbas`:
    - com `valor=null`, a caixa "Todas as abas" está marcada e as 7 caixas estão `disabled`;
    - desmarcar "Todas" chama `onChange([])`;
    - marcar "Leads & Vendas" chama `onChange(["leads"])`;
  - no `RelatoriosClient`:
    - clicar em "Baixar PDF" abre a janela;
    - com nada marcado, "Gerar PDF" fica desabilitado;
    - ao gerar, `fetch` é chamado com `/api/v1/reports/pdf?from=…&to=…&abas=leads`;
    - enquanto está pendente, o botão mostra "Gerando…" e fica `disabled`;
    - com a resposta 500 `{error:{message:"Não consegui gerar o PDF agora."}}`, essa mensagem aparece no aviso (toast) e nenhum link de download é criado;
    - com a resposta 200, o download usa o nome do `content-disposition`;
  - na `AbaEnvioAgendado`: o PUT envia `abas: null` com "Todas" e `abas: ["ia"]` quando só IA está marcada.
- [ ] **Step 2:** Run `pnpm vitest run app/app/relatorios`. Expected: FAIL.
- [ ] **Step 3:** Implement it. Pin these choices:
  - **Download:** `fetch(url, { credentials: "same-origin" })`, depois `blob()`, `URL.createObjectURL` e um `<a download>` temporário;
  - **Aviso de período zerado:** quando o resumo da tela já mostra 0 conversas e 0 leads, a janela exibe "Não há dados neste período; o PDF sairá vazio." sem bloquear;
  - **Período inválido:** o botão continua desabilitado, como hoje.
- [ ] **Step 4:** Run `pnpm vitest run app/app/relatorios lib/relatorios app/api/v1/reports`, `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` and eslint on the changed files. Expected: all exit 0.
- [ ] **Step 5:** Commit: `feat(relatorios): escolha de abas no pdf e no envio agendado`.
