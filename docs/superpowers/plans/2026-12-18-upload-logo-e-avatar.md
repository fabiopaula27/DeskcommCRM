# Upload da logo da empresa e da foto do perfil: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trocar a "URL da logo" (Organização) e a "Avatar URL" (Perfil) por upload de arquivo.

**Architecture:**
- Duas rotas multipart novas gravam no bucket público `brand-logos`, com o prefixo fixado no servidor, e guardam a URL pública em `organizations.settings.documentos.logo_url` e em `user_metadata.avatar_url`.
- Um componente cliente `CampoDeImagem` faz a prévia, o ajuste e o envio imediato.

**Tech Stack:** Next.js route handlers, Supabase Storage (admin client), Zod, React 19, Vitest e RTL.

**Spec:** `docs/superpowers/specs/2026-12-18-upload-logo-e-avatar-design.md`

## Global Constraints
- PNG ou JPEG, conferidos pela assinatura dos bytes, até `TAMANHO_MAXIMO_DO_LOGO` (512 KB, de `lib/branding/logo.ts`). SVG e qualquer outro tipo dão 422.
- Prefixos fixos no servidor, nunca vindos do cliente:
  - logo da empresa: `org/<orgId>/documentos/`;
  - foto: `usuarios/<userId>/avatar/`.
  - O nome do arquivo sai de `caminhoNovoDoLogo(prefixo, ext)`.
- Org vem da sessão (`requireRole("admin", …)`), nunca do body. As mutações chamam `requireSupportWrite(` antes do efeito.
- Auditoria:
  - `organization.documents_logo_updated`, com `{ removido: boolean }`;
  - `user.avatar_updated`, com `{ removido: boolean }`.
- O arquivo anterior só é apagado se o caminho dele começa com o prefixo daquela org ou daquele usuário. Falha ao apagar não reprova a requisição.
- Respostas usam `ok({ url })` e `fail(...)` de `lib/api/wrappers.ts`, com `X-Request-Id`.
- Rotas: confira `lib/auth/public-paths.ts` (cookie basta; não é preciso adicionar caminho) e mantenha o padrão das rotas irmãs.
- Textos de tela com `t()` e entrada em espanhol no mesmo arquivo de mensagens das telas de Configurações.
- Sem SQL. Sem `console.log`. Fragmento em `.changes/upload-logo-e-avatar.md` (`impacto: capacidade_nova`, `secao: adicionado`).

## Review Focus
- Um arquivo PNG renomeado para `.png` mas com conteúdo HTML ou SVG dá 422. Teste na Task 1.
- Uma URL de logo antiga, colada à mão e de outro domínio, nunca é apagada do storage ao trocar. Teste na Task 1.
- Usuário em várias organizações: a foto é por usuário, não por organização. Teste na Task 1.
- Clicar em "Salvar" no formulário de Organização depois do upload não apaga a logo nova. Teste na Task 2.
- Falha no upload mostra um aviso e mantém a prévia anterior. Teste na Task 2.

---

### Task 1: Rotas de upload

**Files:**
- Create:
  - `app/api/v1/organizacao/logo/route.ts`;
  - `app/api/v1/me/avatar/route.ts`;
  - `lib/branding/imagem-enviada.ts` (validação compartilhada).
- Test: `route.test.ts` ao lado de cada rota e `lib/branding/imagem-enviada.test.ts`.

**Interfaces:**
- Produces:
  - `POST` (multipart, campo `arquivo`) → `{ data: { url: string } }`;
  - `DELETE` → `{ data: { url: null } }`;
  - em `lib/branding/imagem-enviada.ts`: `export async function lerImagemEnviada(form: FormData): Promise<{ ok: true; bytes: Uint8Array; ext: "png" | "jpg"; contentType: string } | { ok: false; mensagem: string }>`.
- A rota de logo da organização:
  - lê `settings` da organização, troca só `documentos.logo_url` (preservando o resto de `settings` e de `documentos`) e grava com `.eq("id", orgId)`;
  - deriva o caminho anterior da URL gravada só quando ela contém `/storage/v1/object/public/brand-logos/org/<orgId>/documentos/`.
- A rota do avatar:
  - `getUser()` e depois `auth.admin.updateUserById(user.id, { user_metadata: { ...user.user_metadata, avatar_url } })`;
  - o caminho anterior é derivado só sob `usuarios/<userId>/avatar/`.

- [ ] **Step 1:** Write the failing tests. Cover:
  - PNG válido → 200 com uma URL contendo `brand-logos/org/<orgId>/documentos/`;
  - SVG ou HTML com nome `.png` → 422;
  - 600 KB → 422;
  - sem arquivo → 422;
  - viewer ou agent no logo da organização → 403;
  - DELETE grava null e remove o arquivo anterior do prefixo;
  - URL anterior de outro domínio → não chama `remove`;
  - o avatar grava em `usuarios/<userId>/avatar/` e preserva os outros campos de `user_metadata`;
  - a auditoria é chamada com a ação certa.
- [ ] **Step 2:** Run `pnpm vitest run app/api/v1/organizacao app/api/v1/me/avatar lib/branding/imagem-enviada.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Reuse the signature checks, if they exist, from `app/api/v1/marca/logo/route.ts` / `lib/branding/logo.ts`.
- [ ] **Step 4:** Run the same command, plus `pnpm vitest run tests/unit/suporte-cobertura-de-efeitos.test.ts`. Expected: the new tests pass and the new routes don't appear among the failures.
- [ ] **Step 5:** Commit: `feat(organizacao): upload da logo da empresa e da foto do perfil (rotas)`.

### Task 2: Componente e telas

**Files:**
- Create:
  - `components/branding/CampoDeImagem.tsx`;
  - `components/branding/CampoDeImagem.test.tsx`;
  - `.changes/upload-logo-e-avatar.md`.
- Modify:
  - `app/app/settings/tenant/_form.tsx` (troca o input `logo_url` pelo `CampoDeImagem` com a rota `/api/v1/organizacao/logo` e o rótulo "Logo da empresa (propostas, contratos e Home)");
  - a action ou rota que salva o tenant, para que ela deixe de gravar `documentos.logo_url` (o Salvar não pode sobrescrever a logo);
  - `app/app/settings/profile/_form.tsx` (troca "Avatar URL" pelo `CampoDeImagem` com a rota `/api/v1/me/avatar`, a prévia redonda e o rótulo "Foto do perfil"; o Salvar deixa de enviar `avatar_url`).
- Test: o teste do componente e os ajustes nos testes existentes dos dois formulários.

**Interfaces:**
- Consumes: the routes from Task 1.
- Produces: `export function CampoDeImagem(p: { rotulo: string; rota: string; urlAtual: string | null; forma?: "quadrada" | "redonda"; ajuda?: string })`.
  - Escolher um arquivo roda `ajustarLogo` (de `lib/branding/ajuste-de-logo.ts`, se servir para fotos; senão envia o arquivo como está) e faz o POST com FormData `arquivo`.
  - O sucesso atualiza a prévia, chama `router.refresh()` e mostra um toast "Imagem salva".
  - "Remover" faz o DELETE.
  - Um erro mostra um toast com a mensagem da API e mantém a prévia anterior.

- [ ] **Step 1:** Write the failing tests. Cover:
  - escolher um arquivo faz o POST na rota com o campo `arquivo`, e a prévia mostra a URL devolvida;
  - uma resposta 422 mostra o toast com a mensagem e mantém a prévia antiga;
  - "Remover" faz o DELETE;
  - o formulário de Organização não envia mais `logo_url` no Salvar, e o de Perfil não envia mais `avatar_url`.
- [ ] **Step 2:** Run `pnpm vitest run components/branding app/app/settings`. Expected: FAIL.
- [ ] **Step 3:** Implement and write the fragment.
- [ ] **Step 4:** Run `pnpm vitest run components/branding app/app/settings app/api/v1/organizacao app/api/v1/me tests/unit/fragmentos-de-release.test.ts`, `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json` and eslint on the changed files. Expected: exit 0, except for failures that already existed before this task.
- [ ] **Step 5:** Commit: `feat(organizacao): escolher arquivo da logo e da foto do perfil`.
