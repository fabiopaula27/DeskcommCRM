# Curso SolutCRM com lições (Ler e Simular) — design

**Data:** 2026-12-05
**Sucede:** `2026-11-30-curso-publico-design.md` (que pôs só a CAPA do curso em `/curso`)

## Intenção e porquê

SolutCRM é a marca com que o dono revende este CRM. O curso é o **treinamento
dos clientes dele**: cada tela do sistema com fotos reais, setas, e os dois
modos por lição — **Ler** (foto + explicação passo a passo) e **Simular** (o
aluno clica no lugar certo da foto para avançar). Hoje `/curso` serve só a capa
estática (≈46 KB, sem lições, sem fotos, sem Ler/Simular); o aluno não tem
onde treinar. Referência de comportamento: deskcomm.com.br/curso, por exemplo
`#l.inbox.conhecendo-a-tela` (Ler) e `#s.inbox.conhecendo-a-tela` (Simular).

Sucesso: um cliente abre `solutcrm.gestordaweb.com.br/curso`, vê "SolutCRM"
em todo lugar — inclusive **dentro das fotos** —, entra em Inbox › Conhecendo
a Inbox, lê os 6 passos e refaz a lição no simulador.

## Metas

1. Curso do **cliente** em `/curso`: todos os módulos de `/app/*`, menos uma
   lista de exclusão configurável (de início: `/app/settings/atualizacao`, que
   é trabalho do revendedor).
2. Curso **interno** (equipe do revendedor) com tudo, inclusive os 20 módulos
   do painel `/admin/*` (Tenants, Cobrança, Marca, Platform Admins…).
3. Ler e Simular em toda lição, busca, progresso e "Histórias na tela"
   (demonstrações por nicho) — o que `curso/site/app.js` já faz.
4. Fotos com a marca SolutCRM pintada na tela fotografada.
5. Regerável: quando o produto mudar, recapturar + remontar atualiza o curso.

## Não-metas

- Escrever ou reescrever o texto das lições (`curso/licoes/*.json` fica como está).
- Curso dentro do menu do CRM atrás de login de cliente.
- Inglês nesta rodada (o produto não serve interface em inglês; o gerador só
  captura `pt-BR` e `es`).
- Espanhol nesta rodada (ver "Decisões minhas").

## Anti-metas (falhou mesmo que funcione)

- Cliente vê "DeskComm" ou "AtendeMax" em qualquer lugar, texto ou foto.
- O curso público expõe as telas do painel de dono (`/admin/*`) — revela os
  bastidores da revenda (cobrança dos clientes, troca de marca).
- `/curso` quebra (500) porque a marca não pôde ser lida — hoje ele degrada
  para "SOLUTCRM" e isso tem de continuar.
- Foto com seta apontando para o nada (o capturador já falha alto nisso; não
  silenciar).

## Restrições

- **Hospedagem:** o próprio CRM em `/curso` (decidido em 30/11). Público, sem
  login: `lib/auth/public-paths.ts` já libera `/curso`, `/curso/en`,
  `/curso/es` e `/curso/assets/`.
- **Fotos em `public/curso/`** (decisão do dono): entram na imagem Docker
  (`Dockerfile` linha 129 copia `public/`). Volume: **1.188 fotos** no curso
  do cliente + **256** no interno (333 lições, 86 módulos). Aceito que a
  imagem cresça.
- **Marca em tempo de execução:** `lib/curso/servir.ts` + `lib/curso/marca.ts`
  trocam `AtendeMax|DeskComm|Deskcomm` pelo nome de Admin › Marca, põem o logo
  do login e a cor. Nunca lançam. Isso continua valendo para o curso novo.
  Atenção: `aplicarMarca` troca o logo pela regex
  `<span class="brand-mark">…<span class="brand-name">` da capa antiga; a casca
  do gerador (`curso/site/pagina.html`) usa `marca-d` / `marca-nome`. Ajustar
  um dos dois.
- **Texto de marca dentro dos dados:** `app.js` e `demonstracoes.js` têm
  "DeskComm"/"Deskcomm" literais ("Deskcomm em ação", título da aba, chave de
  localStorage), e duas lições citam a marca no texto (`desempenho.json`,
  `admin-platform-admins.json`). A troca em tempo de execução cobre o HTML
  inteiro, JSON embutido inclusive — conferir com teste, não supor.
- **Fotos não se trocam em tempo de execução.** O nome pintado nas fotos é o
  que estava em `platform_branding` da bancada no momento da captura. Mudou a
  marca → recapturar.
- **Captura exige a bancada local** (`curso/capturar.ts`): app em `next start`
  sobre Supabase local com `baseline.sql` + `scripts/bootstrap-owner.ts`,
  semeado por `curso/semear-demonstracao.ts` (empresa "Clínica Bem Viver"),
  worker PARADO. `curso/seguranca.ts` recusa qualquer URL/banco que não seja
  localhost — não fotografar a VPS de produção.
- **Esta máquina hoje não tem Docker nem pnpm** (só Node). Preparar a bancada
  é a primeira tarefa, e é pré-requisito de tudo que gera foto.
- A pasta não é um repositório git: `commitDaFoto()` em `curso/configuracao.ts`
  chama `git rev-parse HEAD` e falha — usar `CURSO_COMMIT_FOTOS` (40 hex).

## Abordagens consideradas

- **A (escolhida) — gerador do repositório + marca como configuração.**
  `curso/capturar.ts` fotografa a bancada já com a marca SolutCRM gravada;
  `curso/montar.ts` gera o site; `/curso` serve o resultado passando pela
  troca de marca. Regerável, sem cópia divergente.
- **B — copiar o site e trocar o nome à mão.** Descartada: as fotos continuam
  exigindo a bancada, e a cópia envelhece a cada mudança do produto.
- **Reaproveitar as fotos de deskcomm.com.br.** Descartada: mostram a marca
  DeskComm, exatamente o que o cliente não pode ver.
- **Fotos fora do CRM (CDN/bucket).** Recomendada por mim, **recusada pelo
  dono**: fotos ficam em `public/curso/`.

## Como (decidido com o dono)

1. **Bancada local** nesta máquina: Docker Desktop, pnpm, Supabase local pg15
   (`scripts/local-supabase.sh` / `pnpm local:up`), app em `next build && next start`.
2. **Logo (fornecido pelo dono):**
   `https://supabase.gestordaweb.com.br/storage/v1/object/public/brand-logos/platform/a1a44b63-5293-485c-b3f0-6403bbf707fa.png`
   — baixar e subir na bancada como logo de `platform_branding`.
   **Marca na bancada antes da captura:** gravar em `platform_branding` nome
   "SolutCRM", cor e logo do dono (os mesmos que estão em Admin › Marca na
   produção). Fazer isso como passo do seed (ex.: variáveis
   `CURSO_MARCA_NOME`, `CURSO_MARCA_COR`, `CURSO_MARCA_LOGO`), sem gravar
   "SolutCRM" no código.
3. **Capturar** todos os módulos (`/app` e `/admin`) uma vez.
4. **Montar duas saídas** do mesmo conjunto de fotos:
   - cliente: módulos `/app/*` menos a lista de exclusão;
   - interno: todos.
   O `montar.ts` já aceita lista de módulos por argumento e já omite o grupo
   "Admin da plataforma" quando nenhum módulo `/admin` entra.
5. **Servir** em `/curso` (cliente) e no endereço interno, ambos pelo
   `servirCurso` com a troca de marca. As páginas entram como módulo TS (o
   build standalone só leva o que é importado), como já é feito hoje.
6. Fotos em `public/curso/fotos/…`, com `CURSO_BASE="/curso/"` no `montar.ts`
   para os caminhos saírem absolutos. Liberar `/curso/fotos/` em
   `public-paths.ts` (hoje só `/curso/assets/` está liberado).

## Decisões minhas (o dono pode corrigir)

- **Endereço interno:** `/curso/equipe`, **exigindo login de platform admin**
  em vez de só "não divulgado". Já está dentro do CRM, então a trava custa
  pouco, e um link vazado não expõe o painel de dono a qualquer pessoa.
- **Fotos do `/admin` NÃO ficam em `public/`.** Os nomes das fotos são
  previsíveis (módulo/lição/passo); em pasta pública, qualquer pessoa as
  baixaria e veria o painel de dono — a anti-meta. Ficam numa pasta fora de
  `public/` levada pela imagem e são servidas por uma rota que exige platform
  admin (a mesma trava de `/curso/equipe`). As fotos de `/app` seguem em
  `public/curso/fotos/`.
- **Exclusão do curso do cliente** como lista num arquivo de configuração do
  curso (não espalhada no código). Começa com `atualizacao`. A tela excluída
  **some também do menu** do curso (o `montar.ts` hoje mostra como "em breve"
  toda tela `sidebar` do `NAV_CATALOG`; precisa de filtro no menu também).
- **"Histórias na tela" entram nesta rodada**, com a captura própria delas
  (`curso/semear-jornadas.ts` + `curso/capturar-jornadas.ts`), fora da conta
  de 1.188 + 256. Se uma história falhar na captura, o `montar.ts` já a
  descarta e o resto do curso sai — não bloqueia a publicação.
- **Idioma:** só pt-BR nesta rodada. `/curso/en` e `/curso/es` redirecionam
  para `/curso` até existir captura em espanhol, para não sobrar uma capa
  apontando para lições que não existem.
- **Fallback "SOLUTCRM"** em `servir.ts` continua.

- **Cor e tema (o dono mandou prosseguir sem responder):** a captura fica
  **bloqueada por um checkpoint** até alguém conferir em produção, em
  Admin › Marca e em Extensões, a cor hex e se o tema `solutcrm/tema-violeta`
  está ligado. Esses dois valores entram como configuração da bancada
  (`CURSO_MARCA_COR`, `CURSO_TEMA_VIOLETA=ligado|desligado`). Até lá, todo o
  trabalho que não gera foto (bancada, gerador, rotas, testes) segue. Motivo:
  errar aqui custa recapturar ~1.400 fotos.
- **Deploy (idem):** suponho um fork que constrói a própria imagem (o código já
  traz `servir.ts` com "SOLUTCRM", `extensoes/catalogo-solutcrm.json`, tema
  violeta — nada disso existe na imagem oficial). O plano termina em "pronto
  para o build do fork" e inclui verificar, antes do primeiro deploy, de onde
  sai a imagem que a VPS puxa (`APP_IMAGE` no `.env` da VPS). Se for a imagem
  oficial, um `update.sh` apagaria o curso — isso é dito ao dono antes de
  publicar, não descoberto depois.

## Deixado ao construtor

- Formato exato da lista de exclusão e onde ela mora.
- Se a página gerada vira um `.ts` por saída ou um gerador que escreve os `.ts`.
- Ajuste da regex de logo em `aplicarMarca` ou da casca do gerador.
- Compressão das fotos (o capturador grava `.jpg`; escolher qualidade).
- Testes: `aplicarMarca` sobre o HTML gerado (nenhum "DeskComm" sobra, JSON
  continua válido); rota `/curso/equipe` recusa quem não é platform admin;
  curso do cliente não contém nenhum módulo `/admin`; prova pela tela
  (Playwright) de Ler e Simular em `inbox/conhecendo-a-tela`.
