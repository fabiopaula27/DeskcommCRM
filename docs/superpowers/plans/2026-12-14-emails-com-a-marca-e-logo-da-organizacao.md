# E-mails com a marca e logo da organização Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Todo e-mail do CRM com a mesma moldura de marca (textos iguais), moldes com marca para os 6 e-mails do GoTrue, logo da organização no topo direito, e passo a passo de configuração.

**Architecture:** Uma moldura só — `estruturaDeEmail(marca, conteudo)` de `lib/email/templates/estrutura.ts` com `marcaDaSaida()` de `lib/branding/saida.ts` — aplicada a cada e-mail que hoje monta HTML próprio. A rota `app/email-templates/[modelo]/route.ts` passa a servir mais quatro moldes do GoTrue. `UserMenu` mostra o logo da organização ativa.

**Tech Stack:** Next.js 16, React 19, TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-emails-com-a-marca-e-logo-da-organizacao-design.md`

## Global Constraints

- Textos e assuntos dos e-mails **não mudam** (só a moldura).
- Marca de saída só por `marcaDaSaida()`; tema claro; nunca lança; nada de nome de marca fixo (`tests/unit/branding.test.ts`).
- LGPD: e-mail ao titular continua nomeando o controlador (organização); PDF de LGPD sem marca.
- Moldes GoTrue: `token_hash` (nunca `{{ .ConfirmationURL }}`), `&` nos links, chaves duplas do Go sem escape.
- Logo no topo: sem logo ou erro de carregamento → avatar/iniciais atuais; clique abre o mesmo menu.
- Sem `console.log`; `pnpm vitest run` dos arquivos tocados verde.

## Review Focus

1. Marca sem logo (`logoUrl` null) → moldura sem `<img>`, e-mail continua válido (testes nas Tasks 1–2).
2. Nome de marca com `<`/`&` → escapado no HTML (Task 1).
3. E-mail de automação com HTML do usuário → não recebe moldura dupla (Task 1).
4. Organização sem logo / URL que falha → topo mostra iniciais (Task 3).
5. Modelo GoTrue desconhecido → 404 como hoje (Task 2).

---

### Task 1: Moldura única em todos os e-mails do CRM

**Files:**
- Modify: `lib/email/templates/cobranca.ts`, `lib/cobranca/emails.ts`, `lib/email/templates/aviso-de-troca-de-email.ts`, `lib/email/templates/ai-budget-alarm.tsx`, `lib/lgpd/email-delivery.ts`, `lib/lgpd/avisos-do-artigo-12.ts`, `lib/lgpd/sla-alarm.ts`, `lib/relatorios/envio.ts`, `lib/relatorios/envio-real.ts`, `app/actions/onboarding/sendOnboardingInvites.ts`, `app/api/v1/admin/tenants/[id]/members/[userId]/email/route.ts`; mais qualquer outro chamador achado por `grep -rln "sendEmail\|enviarEmail\|html:" lib app --include=*.ts --include=*.tsx` que monte HTML sem `estruturaDeEmail`.
- Test: um teste por e-mail convertido, ao lado do arquivo (ou no `.test.ts` existente).

**Interfaces:**
- Consumes: `estruturaDeEmail(marca: MarcaDeSaida, conteudo: string): string`, `marcaDaSaida(...)` (ver assinatura em `lib/branding/saida.ts:186`).
- Produces: nada novo — cada e-mail continua com a mesma assinatura pública.

- [ ] **Step 1:** Listar no relatório todos os e-mails enviados e se já usam `estruturaDeEmail`.
- [ ] **Step 2:** Para cada um que não usa: teste que (a) o HTML contém o `<img>` do logo quando `marca.logoUrl` existe e não contém quando é null, (b) o texto/assunto atual continua idêntico (snapshot do trecho de conteúdo antes da mudança), (c) nome com `<b>&` sai escapado. Rodar → FAIL.
- [ ] **Step 3:** Envolver o conteúdo atual em `estruturaDeEmail`. Remover só o invólucro próprio (`<html>`, `<body>`, fundo), nunca o texto. Automação (`lib/automation/actions/send-email.ts`): se o corpo do usuário já é um documento HTML completo, não embrulhar; testar os dois casos.
- [ ] **Step 4:** `pnpm vitest run lib/email lib/cobranca lib/lgpd lib/relatorios lib/automation app/actions/onboarding tests/unit/branding.test.ts` → verdes (as 4 falhas antigas de branding em `lib/channels/meta-social/conexao.ts` não contam).
- [ ] **Step 5:** Commit `feat(email): moldura de marca em todos os e-mails do CRM`.

### Task 2: Moldes do GoTrue para os seis e-mails de acesso

**Files:**
- Modify: `lib/email/templates/acesso-gotrue.ts`, `app/email-templates/[modelo]/route.ts`
- Test: `lib/email/templates/acesso-gotrue.test.ts`

**Interfaces:**
- Produces: `ModeloDeAcesso = "confirmation" | "recovery" | "email_change" | "magic_link" | "invite" | "reauthentication"`; `MODELOS_DE_ACESSO` com os seis; `assuntoDoModelo` e `montarTemplateDeAcesso` cobrindo os seis.
- Conteúdo pt-BR (assunto · botão): email_change "Confirme seu novo e-mail · {marca}" · "Confirmar novo e-mail" (link `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email_change`); magic_link "Seu link de acesso · {marca}" · "Entrar" (`type=magiclink`); invite "Você foi convidado · {marca}" · "Aceitar convite" (`type=invite`); reauthentication "Código de verificação · {marca}" — sem botão, mostra `{{ .Token }}`. Seguir o padrão de URL já usado por confirmation/recovery no arquivo (base e redirect).

- [ ] **Step 1:** Testes: cada um dos 4 novos usa `token_hash` (exceto reauthentication, que mostra `{{ .Token }}`), não contém `ConfirmationURL`, usa `&`, tem o logo quando há; rota devolve 200 para os seis e 404 para `xyz`.
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar. **Step 4:** `pnpm vitest run lib/email/templates app/email-templates` → PASS.
- [ ] **Step 5:** Atualizar `docs/deploy-selfhost/README.md` (bloco `GOTRUE_MAILER_TEMPLATES_*`/`SUBJECTS_*`) com os seis. Commit `feat(email): moldes com marca para todos os e-mails de acesso`.

### Task 3: Logo da organização no topo direito

**Files:**
- Modify: `components/shell/UserMenu.tsx` (e o que for preciso para receber a URL do logo da organização ativa, seguindo como o menu lateral já obtém o logo — ver `lib/branding/contexto.tsx`)
- Test: `components/shell/UserMenu.test.tsx`

**Interfaces:**
- Consumes: URL do logo da organização já resolvida pela marca (mesma usada no menu lateral).

- [ ] **Step 1:** Testes: com logo, o botão mostra `<img>` com `alt` = nome da organização e o `aria-label` atual continua; sem logo, mostra `avatar_url` ou iniciais como hoje; `onError` da imagem volta para as iniciais; clique abre o menu.
- [ ] **Step 2:** Rodar → FAIL. **Step 3:** Implementar (logo com `object-contain`, mesma altura do avatar atual, sem distorcer). **Step 4:** Rodar → PASS + `tests/unit/tailwind-tokens.test.ts` sem falha nova.
- [ ] **Step 5:** Commit `feat(shell): logo da organização no topo direito`.

### Task 4: Passo a passo de configuração + verificação

**Files:**
- Create: `docs/runbooks/emails-com-a-marca.md`
- Create: `.changes/emails-com-a-marca.md` (`capacidade_nova`)

- [ ] **Step 1:** Runbook em pt-BR simples: (1) Easypanel › Supabase › variáveis do auth: remetente (`SMTP_ADMIN_EMAIL`, `SMTP_SENDER_NAME` — conferir os nomes usados no compose do Supabase do Easypanel e citar as duas formas `GOTRUE_SMTP_*`), os 6 `GOTRUE_MAILER_TEMPLATES_*=https://<dominio>/email-templates/<modelo>` e `GOTRUE_MAILER_SUBJECTS_*`; reiniciar o auth; (2) tela de e-mail do CRM: remetente; (3) tela de marca da instalação: nome e logo; (4) como testar cada e-mail.
- [ ] **Step 2:** `pnpm typecheck`, `pnpm lint` nos tocados, `pnpm release:conferir`. Commit `docs(email): passo a passo da marca nos e-mails`.
