# Proposta: parcelas, seções livres, contrato e visuais — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A proposta ganha:

- parcelamento estruturado;
- seções livres escolhidas num painel lateral (com OBSERVAÇÕES);
- o tipo Proposta/Contrato, com as partes e as cláusulas;
- 5 visuais novos de PDF, além do visual atual.

**Architecture:** Cinco colunas novas em `crm_proposals`: `tipo_documento`,
`visual_slug`, `parcelas`, `secoes` e `contrato`.

- **Regra pura:** um módulo `lib/propostas/estrutura.ts` guarda os tipos, a
  validação Zod, os leitores tolerantes, a geração de parcelas e o catálogo de
  seções.
- **Documento:** `montarDocumentoDaProposta` passa a usar `secoes` quando ela
  não é nula.
- **PDF:** vira um registro de visuais. Todos leem o mesmo `DocumentoPdfInput`,
  agora estendido.

**Tech Stack:** Next.js 16, React 19, TypeScript, Zod, Vitest,
`@react-pdf/renderer`, Supabase.

**Spec:** `docs/superpowers/specs/2026-12-15-proposta-parcelas-secoes-contrato-design.md`
(ler inteira, incluindo "Decisões do designer").

## Global Constraints

- **Migração:** a migration é `supabase/migrations/20261215120000_9125_proposta_parcelas_secoes_contrato.sql`.
  - Tem `-- manifest:` no cabeçalho, é idempotente (`add column if not exists`)
    e não tem `BEGIN/COMMIT`.
  - O MESMO bloco vai no apêndice do `supabase/baseline.sql`, rotulado
    `-- ---- proposta parcelas/seções/contrato (migration 9125) ----`, ANTES da
    varredura de segurança final do arquivo, que tem de continuar sendo o
    último bloco.
- **As colunas:**
  - `tipo_documento text not null default 'proposta'`, com CHECK
    `crm_proposals_tipo_documento_check in ('proposta','contrato')`. O CHECK é
    criado com `drop constraint if exists` + `add constraint`;
  - `visual_slug text not null default 'padrao'`, sem CHECK;
  - `parcelas jsonb not null default '[]'::jsonb`;
  - `secoes jsonb`, nula;
  - `contrato jsonb`, nula.
- **Visuais:** os slugs são exatamente `padrao`, `classico`, `moderno`,
  `corporativo`, `elegante` e `contrato_verde`.
- **Tetos:** até 60 parcelas, até 40 seções, até 20000 caracteres no texto de
  uma seção e até 120 no título.
- **Formatos:** dinheiro em `valor_cents` inteiro, datas em `YYYY-MM-DD`.
- **Formas de pagamento:** os valores são `boleto`, `pix`, `cartao`,
  `transferencia`, `dinheiro` e `outro`. Os rótulos são "Boleto Bancário",
  "Pix", "Cartão", "Transferência", "Dinheiro" e "Outro".
- **Seções-padrão.** Esta é a ordem do catálogo; o `id` vem antes da seta e o
  título depois:
  `resumo`→"Resumo da proposta", `contexto`→"Contexto",
  `objetivos`→"Objetivos", `solucao`→"Solução",
  `escopo_funcional`→"Escopo funcional", `escopo_tecnico`→"Escopo técnico",
  `premissas`→"Premissas", `limitacoes`→"Limitações", `testes`→"Testes",
  `etapas`→"Etapas do projeto", `prazo`→"Prazo",
  `investimento`→"Investimento", `incluido`→"O que está incluído",
  `nao_incluido`→"O que não está incluído",
  `responsabilidades`→"Responsabilidades do cliente",
  `garantia`→"Garantia e suporte",
  `condicoes_comerciais`→"Condições comerciais",
  `observacoes`→"OBSERVAÇÕES".
  - A seção personalizada usa `id` `custom_<uuid>`.
- **Edição:**
  - a edição de dados só é permitida em rascunho, com as mesmas permissões,
    `revision` e `requireSupportWrite(` das rotas atuais;
  - audit: as ações `proposal.updated`/`proposal.documento_editado` que já
    existem;
  - nada de marca da instalação no PDF: só `marcaDaOrganizacaoParaPdf`.
- **i18n:** todo rótulo novo de tela entra em `lib/i18n/dicionario.ts` (es).
- **Testes:** `pnpm test:unit` é a suíte. `test:db` e o browser NÃO rodam nesta
  máquina, e isso deve ser declarado.

## Review Focus

1. **Proposta antiga** (colunas novas no default, `secoes` nula): abre, gera o
   PDF `padrao` e é enviada idêntica à de hoje.
2. **Parcelas com divisão não exata**, por exemplo 100000 em 3 parcelas: a soma
   tem de dar exatamente o total, com o resto na 1ª parcela.
3. **Vencimento no dia 31**, em mês curto: cai no último dia do mês. 31/01 vira
   28/02 ou 29/02, e depois 31/03.
4. **jsonb com lixo** vindo do banco (objeto no lugar de array, valor negativo,
   data inválida): os leitores descartam a linha ruim e não lançam.
5. **Contrato sem nome ou sem CNPJ/CPF do Contratante:** a prontidão bloqueia o
   envio com o motivo, e a proposta comum não é afetada.

---

### Task 1: Regra pura — `lib/propostas/estrutura.ts`

**Files:**
- Create: `lib/propostas/estrutura.ts`
- Test: `lib/propostas/estrutura.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type FormaDePagamento = "boleto"|"pix"|"cartao"|"transferencia"|"dinheiro"|"outro";
  export const FORMAS_DE_PAGAMENTO: ReadonlyArray<{ valor: FormaDePagamento; rotulo: string }>;
  export interface Parcela { vencimento: string; valor_cents: number; forma: FormaDePagamento; observacao: string | null }
  export interface SecaoLivre { id: string; titulo: string; texto: string }
  export interface Parte { nome: string; documento: string; endereco: string; cidade_uf: string; cep: string; telefone: string; email: string }
  export interface DadosDoContrato { contratante: Parte; contratado: Parte; inicio: string | null; termino: string | null }
  export type TipoDocumento = "proposta" | "contrato";
  export type VisualSlug = "padrao"|"classico"|"moderno"|"corporativo"|"elegante"|"contrato_verde";
  export const VISUAIS: ReadonlyArray<{ slug: VisualSlug; nome: string }>; // nomes: "Padrão (atual)","Clássico","Moderno","Corporativo","Elegante","Contrato verde"
  export const SECOES_PADRAO: ReadonlyArray<{ id: string; titulo: string }>; // Global Constraints, na ordem
  export const parcelaSchema, secaoLivreSchema, dadosDoContratoSchema; // Zod, tetos dos Global Constraints
  export function gerarParcelas(a: { totalCents: number; quantidade: number; primeiroVencimento: string; forma: FormaDePagamento; observacao: string | null }): Parcela[];
  export function somaDasParcelas(p: Parcela[]): number;
  export function lerParcelas(v: unknown): Parcela[];
  export function lerSecoesLivres(v: unknown): SecaoLivre[] | null;   // null = usar o modelo
  export function lerContrato(v: unknown): DadosDoContrato | null;
  export function lerVisual(v: unknown): VisualSlug;                  // desconhecido → "padrao"
  export function lerTipoDocumento(v: unknown): TipoDocumento;        // desconhecido → "proposta"
  export function parteVazia(): Parte;
  ```

- [ ] **Step 1: Write failing tests** in `lib/propostas/estrutura.test.ts`:
  - `gerarParcelas` com `{totalCents:100000, quantidade:3, primeiroVencimento:"2026-02-02", forma:"boleto", observacao:null}`
    devolve os valores `[33334,33333,33333]` e os vencimentos
    `["2026-02-02","2026-03-02","2026-04-02"]`;
  - vencimento no dia 31: `primeiroVencimento:"2026-01-31"`, quantidade 3, dá
    os vencimentos `["2026-01-31","2026-02-28","2026-03-31"]`. Em ano
    bissexto, `"2028-01-31"` leva a `"2028-02-29"`;
  - `quantidade` 0 ou maior que 60, e `totalCents` negativo: lança `RangeError`;
  - `somaDasParcelas(gerarParcelas(...))` é igual a `totalCents` para 1 a 12
    parcelas e para 99999 centavos;
  - `lerParcelas`:
    - `lerParcelas({})` devolve `[]`;
    - num array com `{vencimento:"2026-13-01",…}` e `{valor_cents:-1,…}`, as
      duas linhas são descartadas e as válidas ficam;
  - `lerSecoesLivres(null)` devolve `null`, e `lerSecoesLivres("x")` devolve
    `null`;
  - num array, os itens sem `id` ou `titulo` string são descartados;
  - `lerVisual("xyz")` devolve `"padrao"`, e `lerTipoDocumento(undefined)`
    devolve `"proposta"`;
  - `SECOES_PADRAO.map(s=>s.id)` é igual à lista dos Global Constraints, com
    `observacoes` por último.
- [ ] **Step 2: Run** `pnpm vitest run lib/propostas/estrutura.test.ts`. Esperado: FAIL, porque o módulo não existe.
- [ ] **Step 3: Implement.**
  - O vencimento é calculado só com aritmética de calendário, sem `Date` local.
    Use `Date.UTC`, e o dia é `min(diaOriginal, últimoDiaDoMês)`.
  - O resto da divisão vai na 1ª parcela.
  - Os leitores usam `safeParse` por item e nunca lançam.
- [ ] **Step 4: Run.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat(propostas): regra pura de parcelas, seções livres e contrato`

### Task 2: Schema + rotas de dados (PATCH, criação, revisão)

**Files:**
- Create: `supabase/migrations/20261215120000_9125_proposta_parcelas_secoes_contrato.sql`
- Modify:
  - `supabase/baseline.sql`, no apêndice;
  - `lib/database.types.ts`, com as 5 colunas em `crm_proposals` Row/Insert/Update;
  - `app/api/v1/proposals/[id]/route.ts`;
  - `app/api/v1/proposals/route.ts`;
  - `app/api/v1/proposals/[id]/revise/route.ts`.
- Test:
  - teste co-localizado da rota PATCH, se existir; senão, criar
    `app/api/v1/proposals/[id]/route.campos-novos.test.ts` no padrão de mocks
    dos testes vizinhos;
  - testes da revise.

**Interfaces:**
- Consumes: Task 1, que dá `parcelaSchema`, `secaoLivreSchema`,
  `dadosDoContratoSchema`, `VisualSlug`, `TipoDocumento` e `parteVazia`.
- Produces:
  - **PATCH** `/api/v1/proposals/[id]` aceita, além do atual, os campos
    opcionais:
    - `tipo_documento`;
    - `visual_slug` (enum dos 6);
    - `parcelas` (array, máximo 60);
    - `secoes` (array, máximo 40, ou `null`);
    - `contrato` (objeto ou `null`).
  - **GET** devolve esses campos.
  - **POST** de criação aceita `parcelas` opcional e `tipo_documento` opcional.
  - **Troca para contrato:** o PATCH que muda `tipo_documento` para
    `'contrato'` com `contrato` nulo no banco e sem `contrato` no body preenche
    o snapshot:
    - Contratante: nome, telefone e e-mail do contato da proposta;
    - Contratado: `legal_name` (ou `display_name`) e `cnpj` da organização,
      sempre filtrando por `organization_id` da sessão;
    - o resto dos campos vem de `parteVazia()`.

- [ ] **Step 1: Write failing tests:**
  - o PATCH com `parcelas:[{vencimento:"2026-02-02",valor_cents:500,forma:"pix",observacao:null}]` grava, e 61 parcelas dá 422 `validation_failed`;
  - o PATCH com `visual_slug:"xyz"` dá 422;
  - o PATCH com `tipo_documento:"contrato"` grava o `contrato` com
    `contratante.nome` igual ao nome do contato e `contratado.documento` igual
    ao cnpj da org;
  - o PATCH em proposta não-rascunho continua recusado como hoje;
  - a `revise` copia `tipo_documento`, `visual_slug`, `parcelas`, `secoes` e
    `contrato` para a versão nova.
- [ ] **Step 2: Run** os testes. Esperado: FAIL.
- [ ] **Step 3: Escreva a migration e o apêndice do baseline,** conforme os
  Global Constraints, e acrescente as colunas ao `database.types.ts`.
- [ ] **Step 4: Implemente as rotas.** O jsonb vai como recebido depois do Zod.
  A auditoria do PATCH continua a mesma, com `metadata` listando os campos
  alterados.
- [ ] **Step 5: Run** os testes e
  `pnpm vitest run tests/unit/manifest-x-migrations.test.ts tests/unit/baseline`.
  Esperado: PASS, com exceção das falhas que já existiam (9110–9118), que
  devem ser declaradas.
- [ ] **Step 6: Commit** `feat(propostas): colunas de parcelas, seções, contrato e visual (migration 9125)`

### Task 3: Documento e prontidão usam as seções livres e o contrato

**Files:**
- Modify:
  - `lib/propostas/documento/documento-da-proposta.ts`;
  - `app/api/v1/proposals/[id]/documento/route.ts`;
  - `lib/propostas/prontidao-da-proposta.ts`, e quem chama
    `montarEntradaDeProntidao` (grep).
- Test:
  - `lib/propostas/documento/documento-da-proposta.test.ts`;
  - `lib/propostas/prontidao-da-proposta.test.ts`;
  - teste da rota documento.

**Interfaces:**
- Consumes: Task 1 (`lerSecoesLivres`, `lerContrato`, `lerTipoDocumento`) e as
  colunas da Task 2.
- Produces:
  - **`PropostaParaDocumento`** ganha `secoes: unknown`.
  - **`montarDocumentoDaProposta`:**
    - quando `lerSecoesLivres(proposta.secoes)` não é nula, devolve as seções
      DELA (`{id, title: titulo, body: texto}` renderizado pelas mesmas
      variáveis `{{…}}`, `editada: false`), ignorando `secoes_editadas`;
    - devolve um documento mesmo sem `template_slug` quando há `secoes`;
    - `modelo` passa a aceitar `null` nesse caso. Ajuste o tipo e os
      consumidores.
  - **Rota documento (PATCH `{secaoId, texto}`):** com `secoes` não nula,
    atualiza `texto` do item `secaoId` dentro de `secoes`. `texto: null` em
    seção livre dá 422, porque não há o que restaurar.
  - **Rota documento, novo modo** `{ secoes: SecaoLivre[] }`: grava a lista
    inteira (adicionar, remover, reordenar e o snapshot inicial), com Zod
    `secaoLivreSchema`, no máximo 40. Audita `proposal.documento_editado` com
    `metadata: { estrutura: true, total }`.
  - **Prontidão:**
    - `PropostaParaProntidao` ganha `tipo_documento` e `contrato`;
    - `Prontidao` ganha `contratoCompleto: boolean`, que é `true` quando o tipo
      é proposta;
    - no contrato, exige `contratante.nome`, `contratante.documento` e
      `contratado.nome` não vazios (trim);
    - o motivo exibido é "Preencha nome e CNPJ/CPF do contratante e o nome do
      contratado.".

- [ ] **Step 1: Write failing tests:**
  - com `secoes` igual a `[{id:"resumo",titulo:"Resumo da proposta",texto:"Olá {{client.company_or_name}}"}]`, o documento tem 1 seção com a variável resolvida, e `secoes_editadas` é ignorado;
  - com `secoes` nula, o resultado é idêntico ao de hoje. Este é o snapshot dos
    testes atuais, que têm de continuar passando sem alteração;
  - o PATCH `{secaoId:"resumo",texto:"novo"}` com `secoes` preenchida atualiza o
    item dentro do array;
  - o PATCH `{secoes:[...41 itens]}` dá 422;
  - prontidão:
    - um contrato sem `contratante.documento` dá `contratoCompleto:false`, e o
      envio fica bloqueado;
    - uma proposta comum dá `contratoCompleto:true`.
- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm vitest run lib/propostas app/api/v1/proposals`. Esperado: PASS.
- [ ] **Step 5: Commit** `feat(propostas): documento lê seções livres; prontidão do contrato`

### Task 4: PDF com visuais, parcelas e contrato

**Files:**
- Create:
  - `lib/propostas/documento/visuais/index.ts`, o registro
    `VISUAIS_PDF: Record<VisualSlug, (i: DocumentoPdfInput) => JSX.Element>`;
  - `lib/propostas/documento/visuais/padrao.tsx`, o layout atual movido sem
    mudança visual;
  - `classico.tsx`, `moderno.tsx`, `corporativo.tsx`, `elegante.tsx` e
    `contrato-verde.tsx`;
  - `lib/propostas/documento/visuais/blocos.tsx`, com os blocos
    compartilhados: tabela de parcelas, bloco das partes, assinaturas e
    cláusula numerada.
- Modify:
  - `lib/propostas/documento/pdf-do-documento.tsx`, que passa a despachar pelo
    registro;
  - `lib/propostas/pdf-da-proposta.ts`, que monta os campos novos do input.
- Test:
  - `lib/propostas/documento/pdf-do-documento.test.ts`;
  - `lib/propostas/pdf-da-proposta.test.ts`.

**Interfaces:**
- Consumes: Tasks 1 e 3.
- Produces: `DocumentoPdfInput` ganha
  `tipoDocumento: TipoDocumento; visual: VisualSlug; parcelas: Parcela[]; contrato: DadosDoContrato | null; cidadeData: string | null`.
  O nome do export de render atual fica igual.

**Desenho de cada visual:**

- **Todos:**
  - logo e nome da org no cabeçalho;
  - título "PROPOSTA COMERCIAL" ou "CONTRATO Nº <numero>" (sem número: "CONTRATO");
  - seções;
  - tabela de itens com total;
  - quando há parcelas, a tabela "DADOS DO PAGAMENTO", com as colunas
    Vencimento (DD/MM/AAAA), Valor da parcela, Forma de pagamento e
    Observação;
  - as condições em texto, se existirem;
  - a validade.
- **Contrato, em qualquer visual:**
  - o bloco CONTRATANTE | CONTRATADO lado a lado;
  - "Data de início"/"Data de término";
  - as seções numeradas "1. Título", "2. …";
  - a cidade e a data;
  - duas linhas de assinatura com o nome de cada parte.
- **Cores padrão (escolha do builder dentro deste espírito):**
  - `classico`: preto/amarelo `#F5B731`;
  - `moderno`: roxo `#5B2A86`;
  - `corporativo`: azul `#3B47A8`;
  - `elegante`: grafite `#231F20`;
  - `contrato_verde`: verde `#13695E`.

  Se a org tiver `accent_hex`, ele SUBSTITUI a cor de destaque de todos, menos
  do `padrao`, que segue como hoje.

- [ ] **Step 1: Write failing tests:**
  - `blocosDoDocumento` e o render do `padrao` com input antigo produzem a
    mesma árvore de hoje. Os testes existentes passam sem edição;
  - para cada um dos 6 slugs, `renderPdf` (o export atual) gera um Buffer que
    começa com `%PDF`;
  - com 2 parcelas, a árvore contém "DADOS DO PAGAMENTO" e "02/02/2026";
  - com `tipoDocumento:"contrato"` e numero 18, contém "CONTRATO Nº 18",
    "CONTRATANTE", "CONTRATADO" e "1. ";
  - um `visual` desconhecido cai no `padrao`.
- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implement.** Mova o layout atual para `padrao.tsx` antes de
  criar os outros, e rode os testes existentes para provar que nada mudou.
- [ ] **Step 4: Run** `pnpm vitest run lib/propostas`. Esperado: PASS.
- [ ] **Step 5: Commit** `feat(propostas): 5 visuais de PDF, parcelas e layout de contrato`

### Task 5: Telas — Nova proposta e editor

**Files:**
- Modify:
  - `app/app/proposals/novo/_client.tsx`;
  - `app/app/proposals/[id]/_client.tsx`.
- Create:
  - `app/app/proposals/_components/ParcelamentoEditor.tsx`;
  - `app/app/proposals/_components/PainelDeSecoes.tsx`;
  - `app/app/proposals/_components/DadosDoContratoForm.tsx`.
- Modify: `lib/i18n/dicionario.ts`, com as traduções es de todo rótulo novo.
- Test:
  - `app/app/proposals/_components/*.test.tsx`;
  - `app/app/proposals/[id]/_client.test.tsx`.

**Interfaces:**
- Consumes: Tasks 1 a 3 (as rotas e os campos).
- Produces, quanto ao comportamento:
  - **`ParcelamentoEditor`**:
    - props: `{ totalCents: number; parcelas: Parcela[]; onChange(p: Parcela[]): void; desabilitado?: boolean }`;
    - um interruptor "Parcelar". Ligado, mostra quantidade, 1º vencimento,
      forma (select com `FORMAS_DE_PAGAMENTO`), observação e o botão "Gerar
      parcelas";
    - tabela editável com vencimento, valor em R$, forma, observação e remover;
    - a linha "Soma das parcelas: R$ X";
    - quando a soma difere do total, o aviso "A soma das parcelas (R$ X) é
      diferente do total da proposta (R$ Y)." sem bloquear;
    - desligar o interruptor chama `onChange([])`.
  - **Nova proposta:** debaixo de "Condições de pagamento / Observações", o
    `ParcelamentoEditor` com `totalCents` 0. Aqui o total ainda não existe, e o
    aviso só aparece no editor. As parcelas são mandadas no POST.
  - **`PainelDeSecoes`**:
    - lateral no editor, com a lista `SECOES_PADRAO` mais "Seção
      personalizada";
    - um item já presente aparece marcado e com o botão remover;
    - a lista das seções atuais tem ↑/↓;
    - a primeira ação com `secoes` nula manda `{secoes: <seções atuais renderizadas>}`
      e depois aplica a ação;
    - uma seção nova recebe o texto da seção do modelo de mesmo título, se
      houver, ou vazio.
  - **Editor** (barra de dados da proposta):
    - select "Tipo do documento" (Proposta/Contrato);
    - select "Visual do PDF" (`VISUAIS`);
    - `ParcelamentoEditor` com o total real;
    - `DadosDoContratoForm`, só quando for contrato, com Contratante e
      Contratado (os campos de `Parte`), início e término;
    - ao escolher Contrato com `secoes` nula, o editor manda primeiro o snapshot
      `{secoes: <seções atuais>}`, que viram as cláusulas;
    - tudo é salvo pelo PATCH com `revision`;
    - "Ver como cliente"/prévia mostra as parcelas;
    - o botão Enviar respeita `contratoCompleto`.

- [ ] **Step 1: Write failing tests** (Testing Library):
  - no ParcelamentoEditor, ligar, informar 3 e clicar "Gerar parcelas" com o
    total 100000 mostra 3 linhas, e a soma é R$ 1.000,00;
  - ao editar uma linha para 1,00, aparece o aviso de diferença;
  - no PainelDeSecoes, clicar "OBSERVAÇÕES" com `secoes` nula manda primeiro o
    snapshot e depois a lista com `observacoes` no fim;
  - ↑ troca a ordem;
  - no Editor, escolher Contrato mostra os campos de Contratante, e Proposta os
    esconde;
  - com contrato incompleto, o Enviar fica desabilitado com o motivo.
- [ ] **Step 2: Run.** Esperado: FAIL.
- [ ] **Step 3: Implement,** usando os componentes de `components/ui` já
  usados nessas telas e os tokens do tema (não use cor fixa; ver
  `tests/unit/tailwind-tokens.test.ts`).
- [ ] **Step 4: Run** `pnpm vitest run app/app/proposals tests/unit/i18n` e
  `npx eslint app/app/proposals`. Esperado: PASS.
- [ ] **Step 5: Commit** `feat(propostas): parcelamento, painel de seções, contrato e visual nas telas`

### Task 6: Fechamento

**Files:**
- Create: `.changes/proposta-parcelas-secoes-contrato.md` (`capacidade_nova`),
  no formato dos fragmentos vizinhos.

- [ ] **Step 1: Escreva o fragmento.**
- [ ] **Step 2: Run** `pnpm test:unit > ../vt-proposta.log 2>&1; echo exit=$?`.
  Compare as falhas com as falhas já conhecidas (lista na seção "Errors" do
  resumo da sessão). Toda falha nova em arquivo tocado é corrigida.
- [ ] **Step 3: Commit** `docs(propostas): fragmento da release`.
