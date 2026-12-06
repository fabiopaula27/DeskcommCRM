# Curso SolutCRM com lições (Ler e Simular) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trocar a capa fixa de `/curso` pelo curso completo gerado por `curso/montar.ts` (lições com Ler e Simular, fotos reais com a marca SolutCRM), e servir um curso interno com o painel `/admin` em `/curso/equipe`, só para platform admin.

**Architecture:** O gerador existente (`curso/capturar.ts` → `curso/montar.ts`) ganha um "público" (`cliente` | `equipe`) que filtra módulos e menu, e um prefixo de foto por público. Um script novo (`curso/publicar-no-crm.ts`) transforma as duas saídas em módulos TS (`lib/curso/paginas/cliente.ts`, `equipe.ts`) e copia as fotos: as de `/app` para `public/curso/capturas/`, as de `/admin` para `curso-equipe/capturas/` (fora de `public/`). As rotas passam o HTML por `aplicarMarca` em tempo de execução, como hoje.

**Tech Stack:** Next.js 16 route handlers, TypeScript, Vitest, Playwright, Supabase local (pg15), Docker Desktop.

**Spec:** `docs/superpowers/specs/2026-12-05-curso-com-licoes-design.md`

## Global Constraints

- Curso do cliente: todo módulo cuja `tela` começa com `/app/`, menos os ids em `MODULOS_FORA_DO_CLIENTE = ["atualizacao"]`; tela excluída some também do menu.
- Curso interno: todos os módulos (os 20 `/admin/*` inclusive), em `/curso/equipe`, exigindo `requirePlatformAdmin()` (`lib/auth/requirePlatformAdmin.ts`).
- Fotos de `/admin` **nunca** em `public/`; servidas só por rota que chama `requirePlatformAdmin()`.
- Só pt-BR. `/curso/en` e `/curso/es` respondem redirect 307 para `/curso`.
- `servirCurso` nunca lança; sem marca legível sai "SOLUTCRM" (comportamento atual de `lib/curso/servir.ts`).
- Nenhum "DeskComm", "Deskcomm" ou "AtendeMax" visível ao aluno (texto, título, JSON embutido).
- "SolutCRM", a cor e o logo entram na bancada por variável (`CURSO_MARCA_NOME`, `CURSO_MARCA_COR`, `CURSO_MARCA_LOGO`, `CURSO_TEMA_VIOLETA`), nunca escritos no código do gerador.
- Logo do dono: `https://supabase.gestordaweb.com.br/storage/v1/object/public/brand-logos/platform/a1a44b63-5293-485c-b3f0-6403bbf707fa.png`.
- **Checkpoint:** nenhuma captura roda sem `CURSO_MARCA_COR` (hex `#rrggbb`) e `CURSO_TEMA_VIOLETA` (`ligado`|`desligado`) definidos com os valores conferidos na produção.
- A pasta não é repositório git: passos "Commit" valem quando for; capturas usam `CURSO_COMMIT_FOTOS=<40 hex>`.
- Capturador e seed só falam com localhost (`curso/seguranca.ts`); worker parado durante o seed.

## Review Focus

1. Nome de marca com `&`, `"` ou `<` (ex.: "Solut & Cia") dentro do `<script id="dados" type="application/json">` → o JSON continua válido e o aluno lê o nome literal (não `&amp;`). Teste na Task 3.
2. Pedido de foto do `/admin` sem sessão ou com sessão de cliente comum → nunca 200 com a imagem. Teste na Task 4.
3. Nome de arquivo malicioso na rota de foto interna (`..%2F`, `../../.env`) → 404, nada lido fora da pasta. Teste na Task 4.
4. Instalação sem `curso-equipe/` no disco (imagem antiga, build sem as fotos) → `/curso` continua 200; a rota de foto interna responde 404, não 500. Teste na Task 4.
5. Curso do cliente com algum módulo `/admin` ou link `#m.admin-…` no HTML gerado → falha a publicação. Teste na Task 2.

---

### Task 1: Público do curso no gerador (`cliente` | `equipe`)

**Files:**
- Create: `curso/publico.ts`, `curso/publico.test.ts`
- Modify: `curso/montar.ts` (seleção de módulos ~linha 45, menu ~linha 160, prefixo das fotos ~linha 235)

**Interfaces:**
- Produces:
  - `type Publico = "cliente" | "equipe"`
  - `const MODULOS_FORA_DO_CLIENTE: readonly string[]` (= `["atualizacao"]`)
  - `function publicoDoCurso(env = process.env): Publico` — lê `CURSO_PUBLICO`, padrão `"equipe"` (preserva o comportamento atual do `montar.ts`), lança em valor desconhecido.
  - `function moduloEntra(m: { id: string; tela: string }, p: Publico): boolean`
  - `function telaEntraNoMenu(href: string, p: Publico): boolean` — no cliente, recusa `/admin/*` e a `tela` de todo módulo em `MODULOS_FORA_DO_CLIENTE` (`/app/settings/atualizacao`).
  - `function prefixoDaFoto(tela: string, base: string, baseAdmin: string): string` — `/admin/*` → `baseAdmin`, senão `base`.
  - `montar.ts` lê `CURSO_PUBLICO`, `CURSO_BASE` (já existe) e `CURSO_BASE_ADMIN` (novo, padrão = `CURSO_BASE`).

- [ ] **Step 1: Testes que falham** em `curso/publico.test.ts`:
  - `moduloEntra({id:"inbox",tela:"/app/inbox"},"cliente") === true`
  - `moduloEntra({id:"admin-cobranca",tela:"/admin/cobranca"},"cliente") === false`
  - `moduloEntra({id:"atualizacao",tela:"/app/settings/atualizacao"},"cliente") === false`
  - `moduloEntra({id:"admin-cobranca",tela:"/admin/cobranca"},"equipe") === true`
  - `telaEntraNoMenu("/app/settings/atualizacao","cliente") === false`; `telaEntraNoMenu("/app/inbox","cliente") === true`
  - `publicoDoCurso({}) === "equipe"`; `publicoDoCurso({CURSO_PUBLICO:"x"})` lança
  - `prefixoDaFoto("/admin/marca","/curso/","/curso/equipe/") === "/curso/equipe/"`; `prefixoDaFoto("/app/inbox","/curso/","/curso/equipe/") === "/curso/"`
- [ ] **Step 2:** `pnpm vitest run curso/publico.test.ts` → FAIL (módulo não existe).
- [ ] **Step 3:** Implementar `curso/publico.ts`. Em `montar.ts`: filtrar `modulos` com `moduloEntra`; no `menu`, filtrar itens com `telaEntraNoMenu` (o grupo "Admin da plataforma" já some quando nenhum módulo `/admin` entra); no laço que prefixa `c.foto`, usar `prefixoDaFoto(telaDoModuloDaChave, BASE, BASE_ADMIN)` — a chave começa pelo id do módulo (`chaveDoPasso`); para capturas de jornada, usar `BASE`. Validar `CURSO_BASE_ADMIN` com a mesma regex de `CURSO_BASE`.
- [ ] **Step 4:** `pnpm vitest run curso/` → PASS (inclui os testes existentes do curso).
- [ ] **Step 5:** Commit `feat(curso): publico cliente/equipe no gerador`.

### Task 2: Publicar as saídas no CRM

**Files:**
- Create: `curso/publicar-no-crm.ts`, `curso/publicar-no-crm.test.ts`
- Create (gerados pelo script, não à mão): `lib/curso/paginas/cliente.ts`, `lib/curso/paginas/equipe.ts`, `public/curso/capturas/*`, `curso-equipe/capturas/*`
- Modify: `Dockerfile` (perto da linha 129: `COPY --from=build --chown=nextjs:nodejs /app/curso-equipe ./curso-equipe`)

**Interfaces:**
- Consumes: saídas do `montar.ts` (Task 1): `<dir>/index.html` e `<dir>/capturas/*` para cada público.
- Produces:
  - `export const HTML_CLIENTE: string` em `lib/curso/paginas/cliente.ts`; `export const HTML_EQUIPE: string` em `lib/curso/paginas/equipe.ts` (mesmo cabeçalho `/* Gerado … — não editar à mão. */ // prettier-ignore` de `pt.ts`).
  - `function separarFotos(capturas: Record<string,{foto:string}>, telaDaChave: (chave:string)=>string|undefined): { app: string[]; admin: string[] }`
  - `function conferirCursoDoCliente(html: string): void` — lança se o JSON de `#dados` tiver módulo com `tela` `/admin/*` ou id em `MODULOS_FORA_DO_CLIENTE`, ou se o HTML contiver `/curso/equipe/`.
  - Uso: `pnpm exec tsx curso/publicar-no-crm.ts <saida-cliente> <saida-equipe>`

- [ ] **Step 1: Testes que falham:** `separarFotos` põe `admin-marca--x--p1` em `admin` e `inbox--conhecendo-a-tela--p1` em `app`; chave de jornada (sem módulo) vai para `app`. `conferirCursoDoCliente` lança com um HTML cujo `#dados` tem `{"modulos":[{"id":"admin-cobranca","tela":"/admin/cobranca"}]}` e passa com só `/app/inbox`.
- [ ] **Step 2:** `pnpm vitest run curso/publicar-no-crm.test.ts` → FAIL.
- [ ] **Step 3:** Implementar. O script chama `conferirCursoDoCliente` antes de escrever qualquer arquivo; apaga e recria `public/curso/capturas/` e `curso-equipe/capturas/`; escreve os `.ts` com `JSON.stringify(html)`.
- [ ] **Step 4:** `pnpm vitest run curso/publicar-no-crm.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(curso): publicar saidas do gerador no CRM`.

### Task 3: `aplicarMarca` cobre a casca do gerador

**Files:**
- Modify: `lib/curso/marca.ts`, `lib/curso/marca.test.ts`

**Interfaces:**
- Produces: mesma assinatura `aplicarMarca(html: string, marca: MarcaDoCurso): string`.

- [ ] **Step 1: Testes que falham** (HTML de teste copiado da casca de `curso/site/pagina.html`: `<span class="marca-d" aria-hidden="true">D</span>\n      <span class="marca-nome">DeskComm</span>` + `<script id="dados" type="application/json">{"t":"Deskcomm em ação"}</script>`):
  - com logo: contém `<img class="brand-logo"` e não contém `class="marca-d"` nem `class="marca-nome">DeskComm`.
  - com `nome: 'Solut & "Cia" <x>'`: `JSON.parse` do conteúdo de `#dados` dá `{"t":'Solut & "Cia" <x> em ação'}` e o conteúdo não contém `</` cru.
  - com `accent: "#7c3aed"`: contém `--oliva:#7c3aed` e **não** altera `--marca` (cor das anotações).
  - nenhum `DeskComm|Deskcomm|AtendeMax` sobra fora de `#dados`.
- [ ] **Step 2:** `pnpm vitest run lib/curso/marca.test.ts` → FAIL.
- [ ] **Step 3:** Implementar: segunda regex de logo para a casca do gerador (com espaços entre os spans); trocar o nome dentro de `#dados` com `JSON.stringify(nome).slice(1,-1).replace(/</g,"\\u003c")` e no resto com `escapar`; accent também em `--oliva` e `--oliva-forte`. Manter os testes antigos verdes (a capa antiga ainda é servida até a Task 4).
- [ ] **Step 4:** `pnpm vitest run lib/curso/` → PASS.
- [ ] **Step 5:** Commit `feat(curso): marca na casca do curso gerado`.

### Task 4: Rotas do curso

**Files:**
- Modify: `lib/curso/servir.ts` (idiomas → `"cliente" | "equipe"`), `app/curso/route.ts`, `app/curso/en/route.ts`, `app/curso/es/route.ts`, `lib/auth/public-paths.ts` (linhas ~249-251)
- Create: `app/curso/equipe/route.ts`, `app/curso/equipe/capturas/[arquivo]/route.ts`, `lib/curso/foto-interna.ts`, `lib/curso/foto-interna.test.ts`
- Delete: `lib/curso/paginas/pt.ts`, `en.ts`, `es.ts` e `public/curso/assets/` (capa antiga) — só depois de `cliente.ts` existir.
- Test: `lib/curso/marca.test.ts` (bloco `isPublicPath` existente)

**Interfaces:**
- Consumes: `HTML_CLIENTE`, `HTML_EQUIPE` (Task 2); `requirePlatformAdmin()`.
- Produces:
  - `servirCurso(publico: "cliente" | "equipe"): Promise<Response>`
  - `function caminhoDaFotoInterna(arquivo: string, raiz: string): string | null` — `null` se `arquivo` não casar `^[a-z0-9-]+(--[a-z0-9-]+){2}\.(jpg|png|webp)$`.
  - `GET /curso/equipe/capturas/[arquivo]`: `requirePlatformAdmin()` primeiro; depois 404 se `caminhoDaFotoInterna` devolver `null` ou o arquivo não existir; 200 com `content-type` da extensão e `cache-control: private, max-age=3600`.

- [ ] **Step 1: Testes que falham:**
  - `isPublicPath("/curso/capturas/inbox--x--p1.jpg") === true`
  - `isPublicPath("/curso/equipe") === false`; `isPublicPath("/curso/equipe/capturas/admin-marca--x--p1.jpg") === false`
  - `caminhoDaFotoInterna("../../.env", "/r") === null`; `caminhoDaFotoInterna("admin-marca--trocar--p1.jpg", "/r") === "/r/admin-marca--trocar--p1.jpg"`
  - rota de foto interna sem `curso-equipe/` no disco → 404 (mock de `requirePlatformAdmin` resolvendo; `fs` sem a pasta).
  - rota de foto interna com `requirePlatformAdmin` lançando redirect → a resposta não é 200 (mock que lança o erro de redirect do Next).
- [ ] **Step 2:** `pnpm vitest run lib/curso/` → FAIL.
- [ ] **Step 3:** Implementar. `public-paths.ts`: trocar `/^\/curso\/assets\//` por `/^\/curso\/capturas\//` (a capa antiga sai). `/curso/en` e `/curso/es`: `NextResponse.redirect(new URL("/curso", req.url), 307)`. `/curso/equipe`: `await requirePlatformAdmin()` e depois `servirCurso("equipe")`. A raiz das fotos internas é `path.join(process.cwd(), "curso-equipe", "capturas")`.
- [ ] **Step 4:** `pnpm vitest run lib/curso/ && pnpm typecheck && pnpm lint` → PASS, zerados.
- [ ] **Step 5:** Commit `feat(curso): servir curso do cliente e da equipe`.

### Task 5: Marca e tema na bancada, com checkpoint

**Files:**
- Create: `curso/marca-da-bancada.ts`, `curso/marca-da-bancada.test.ts`
- Modify: `curso/semear-demonstracao.ts` (aplicar a marca depois de restaurar `DA_INSTALACAO`, ~linha 352, em toda rodada), `curso/capturar.ts` e `curso/capturar-jornadas.ts` (checkpoint no início)

**Interfaces:**
- Produces:
  - `type MarcaDaBancada = { nome: string; cor: string; logoUrl: string; temaVioleta: boolean }`
  - `function marcaDaBancada(env = process.env): MarcaDaBancada` — lança com mensagem que nomeia a variável faltante se `CURSO_MARCA_NOME`, `CURSO_MARCA_COR` (`/^#[0-9a-fA-F]{6}$/`), `CURSO_MARCA_LOGO` (https) ou `CURSO_TEMA_VIOLETA` (`ligado|desligado`) faltar ou for inválida.
  - `async function aplicarMarcaNaBancada(m: MarcaDaBancada, ctx): Promise<void>` no seed — baixa o logo, sobe no Storage local (bucket `brand-logos`), grava `platform_branding` (nome, accent_hex, logo) e liga/desliga o tema `solutcrm/tema-violeta` para a organização de demonstração pelo mesmo caminho que a tela de Extensões usa (localizar em `lib/extensions/` a partir de `lib/extensions/tema-violeta-solutcrm.test.ts`).

- [ ] **Step 1: Testes que falham:** `marcaDaBancada({})` lança mencionando `CURSO_MARCA_COR`; com `CURSO_MARCA_COR="roxo"` lança; com `CURSO_TEMA_VIOLETA="sim"` lança; com os quatro válidos devolve `temaVioleta: true` para `"ligado"`.
- [ ] **Step 2:** `pnpm vitest run curso/marca-da-bancada.test.ts` → FAIL.
- [ ] **Step 3:** Implementar; chamar `marcaDaBancada()` na primeira linha executável de `capturar.ts` e `capturar-jornadas.ts`, antes de abrir o navegador.
- [ ] **Step 4:** `pnpm vitest run curso/` → PASS.
- [ ] **Step 5:** Commit `feat(curso): marca e tema da bancada por variavel`.

### Task 6: Bancada, captura e publicação (operacional)

Sem código novo; cada passo tem resultado conferível. **Bloqueado no Step 3 até o dono informar cor e tema.**

- [ ] **Step 1: Ferramentas.** Instalar Docker Desktop (WSL2) e pnpm (`corepack enable`). Conferir: `docker version` e `pnpm -v` respondem.
- [ ] **Step 2: Bancada.** Seguir a "Receita de ambiente fresco" do `CLAUDE.md`: Supabase local pg15, `supabase/baseline.sql`, `scripts/bootstrap-owner.ts`, `pnpm install`, `next build && next start -p 3460`, worker parado. Conferir: `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3460/app` → `307`.
- [ ] **Step 3: Checkpoint.** Pedir ao dono a cor hex e o estado do tema violeta (Admin › Marca e Extensões da produção). Exportar `CURSO_MARCA_NOME=SolutCRM`, `CURSO_MARCA_COR`, `CURSO_MARCA_LOGO=<URL do logo nas Global Constraints>`, `CURSO_TEMA_VIOLETA`, `CURSO_COMMIT_FOTOS`. Conferir: `pnpm exec tsx -e "import('./curso/marca-da-bancada.ts').then(m=>console.log(m.marcaDaBancada()))"` imprime os quatro campos.
- [ ] **Step 4: Seed + 1 lição de prova.** `pnpm exec tsx curso/semear-demonstracao.ts`, depois `CURSO_URL=http://127.0.0.1:3460 pnpm exec tsx curso/capturar.ts inbox conhecendo-a-tela`. Abrir as 6 fotos e conferir a olho: logo e nome SolutCRM no menu do app, cores do tema conforme o Step 3. **Mostrar uma foto ao dono antes de seguir** (evita recapturar ~1.400).
- [ ] **Step 5: Captura completa.** `CURSO_ANTES_DA_LICAO="pnpm exec tsx curso/semear-demonstracao.ts" pnpm exec tsx curso/capturar.ts`; depois as jornadas (`curso/semear-jornadas.ts` + `curso/capturar-jornadas.ts`). Conferir: `capturas.json` com `falhas` vazio.
- [ ] **Step 6: Montar as duas saídas.**
  `CURSO_PUBLICO=cliente CURSO_BASE=/curso/ CURSO_SAIDA=curso/saida-cliente pnpm exec tsx curso/montar.ts` e
  `CURSO_PUBLICO=equipe CURSO_BASE=/curso/ CURSO_BASE_ADMIN=/curso/equipe/ CURSO_SAIDA=curso/saida-equipe pnpm exec tsx curso/montar.ts`
  (antes, copiar `capturas.json` e `capturas/` da saída da captura para cada `CURSO_SAIDA`). Conferir: cada um imprime `N módulo(s), M fotos`; cliente sem nenhum `admin-`.
- [ ] **Step 7: Publicar.** `pnpm exec tsx curso/publicar-no-crm.ts curso/saida-cliente curso/saida-equipe`. Conferir: `ls public/curso/capturas | wc -l` ≈ fotos do cliente + jornadas; `ls curso-equipe/capturas | wc -l` = 256.
- [ ] **Step 8:** `pnpm gov:verify` → verde. Commit `feat(curso): curso completo com fotos SolutCRM`.

### Task 7: Prova pela tela

**Files:**
- Create: `tests/e2e/curso-licoes.spec.ts`; evidência em `evidence/curso-licoes/`
- Modify: `.github/workflows/e2e.yml` (`FORA_DO_CI`, motivo: "depende da marca da bancada pintada nas fotos; prova local")

- [ ] **Step 1: Spec** (contra `next start` local com as rotas da Task 4):
  - `/curso` → 200; `page.content()` não casa `/DeskComm|Deskcomm|AtendeMax/`; menu sem "Admin da plataforma" e sem "Atualização do sistema".
  - `/curso#l.inbox.conhecendo-a-tela` → 6 passos, cada um com `<img>` carregada (`naturalWidth > 0`); screenshot `evidence/curso-licoes/ler.png`.
  - `/curso#s.inbox.conhecendo-a-tela` → clicar na área do `clicar` do passo p2 avança para o p3 (medir com `getBoundingClientRect`, não a olho); screenshot `evidence/curso-licoes/simular.png`.
  - `/curso/equipe` sem sessão → URL final contém `/login`.
  - `/curso/equipe` como platform admin (conta do `bootstrap-owner`) → menu tem "Admin da plataforma" e uma foto de `/curso/equipe/capturas/` carrega.
  - `/curso/en` → URL final `/curso`.
- [ ] **Step 2:** `pnpm playwright test tests/e2e/curso-licoes.spec.ts` → PASS; screenshots em `evidence/curso-licoes/`.
- [ ] **Step 3:** `pnpm test:unit > vt.log 2>&1; echo "exit=$?"` → `exit=0`. Commit `test(curso): prova pela tela do curso com licoes`.

### Task 8: Caminho até a produção (verificação, sem deploy)

- [ ] **Step 1:** Perguntar ao dono, ou ler no `.env` da VPS, o valor de `APP_IMAGE`. Se apontar para `ghcr.io/melgarafael/deskcommcrm:*`, **parar e avisar**: a imagem oficial não tem este código, e o próximo `update.sh` apagaria o curso. Se apontar para a imagem do fork, registrar de onde ela é construída.
- [ ] **Step 2:** Medir o crescimento da imagem: `du -sh public/curso curso-equipe` e reportar ao dono junto com o resultado do Step 1. Deploy fica com o dono.
