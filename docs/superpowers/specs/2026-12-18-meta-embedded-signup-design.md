# Conectar a API Oficial da Meta pela janela da Meta (Embedded Signup + coexistência)

Data: 2026-12-18 · Pendência de origem: #1632 · Destino: **núcleo** (é o modo de conectar um canal que já é núcleo; sem nenhuma organização ativar nada, a operação comum segue inteira).

## Intenção

Hoje, para conectar o número oficial, o administrador da organização copia três valores do painel da Meta (ID do número, ID da WABA, token) para o formulário em **Conexões › API Oficial (Meta)** (`components/connections/CanalOficialClient.tsx` → `POST /api/v1/channels/official`). Isso exige saber navegar no painel de desenvolvedor da Meta, gerar token de usuário do sistema e não confundir token temporário com permanente — inviável para o cliente leigo de quem revende o CRM.

O dono do produto quer o fluxo que concorrentes (ex.: Scale4) oferecem: um botão que abre a **janela oficial da Meta**, onde o cliente entra com o Facebook, escolhe a empresa e conecta um número — **novo** ou **o mesmo do app WhatsApp Business do celular (coexistência)**. O CRM recebe o resultado e conclui a conexão sozinho; o cliente nunca vê token nem ID.

## Decisões do dono do produto

1. **O formulário manual sai da tela de Conexões.** Só o botão da janela da Meta fica. (Números já conectados seguem funcionando e aparecem como hoje.)
2. Toda configuração **da instalação** que o novo fluxo precisar fica em **Admin › API Oficial da Meta desta instalação** (`app/admin/(protected)/meta/page.tsx`, tabela `platform_meta_app`, migration 0257), visível só ao platform admin.
3. Abordagem: **janela oficial da Meta aberta direto na tela de Conexões** (Facebook JS SDK + `FB.login` com `config_id`).

## Objetivos

- Botão "Conectar com a Meta" em Conexões › API Oficial (Meta), papel `admin` da organização (mesmo `requireRole` da rota atual).
- A janela oferece número novo e coexistência (`extras.featureType = "whatsapp_business_app_onboarding"` na chamada do SDK; sessionInfoVersion atual da Meta).
- Ao concluir: o servidor troca o `code` por token de negócio (`/oauth/access_token` com App ID + App Secret da instalação), valida, grava a sessão do canal pelas mesmas colunas e cifra de hoje (`meta_phone_number_id`, `meta_waba_id`, `meta_token_encrypted`, `webhook_path_token`), inscreve o app na WABA e registra o webhook do número (`lib/channels/meta/webhook-da-sessao.ts`, já existente), e para número **novo** registra o número na Cloud API (`POST /{phone_number_id}/register` com PIN gerado pelo servidor). Em coexistência **não** registra (o número já está no app; a Meta trata).
- Admin ganha dois campos: **ID do aplicativo (App ID)** e **ID de configuração do Cadastro incorporado (config_id)**. App ID é público (vai ao browser); config_id também. A chave secreta segue como está.
- Erros da janela (cancelou, não terminou, Meta recusou) aparecem na tela em português, com o que fazer.

## Não-objetivos

- Importar histórico de conversas da coexistência (até 180 dias) — fica para depois.
- Aprovação do app como Provedor de Tecnologia — é processo na Meta, fora do código. Sem ela, a janela só conecta números da própria empresa dona do app; a tela deve dizer isso quando a Meta recusar.
- Mudar ingestão, envio, templates ou o tratamento de coexistência já existente (`smb_message_echoes`, `smb_app_state_sync`).

## Anti-objetivos (falha mesmo se "funcionar")

- Organização vinda do corpo da requisição — vem da sessão (`requireRole`), como hoje.
- Token aparecer no browser, em log ou em query string.
- Conexão gravada como "conectada" com webhook falho em silêncio — o desfecho do webhook segue gravado e mostrado como hoje (`meta_webhook_override_*`).
- Instalação sem App ID/config_id mostrar um botão que quebra: sem configuração, a aba diz "o administrador da instalação ainda não configurou a conexão com a Meta" (e, para platform admin, link para Admin › API Oficial).

## Restrições

- Doutrina do repo: Zod no corpo, `ok()/fail()`, audit log na mutação, `requireSupportWrite` antes do efeito, rate limit, sem `console.log`.
- Schema novo (colunas `app_id`, `embedded_signup_config_id` em `platform_meta_app`) = migration versionada com `-- manifest:` + apêndice idempotente no `baseline.sql`; leitura com piso de `.env` (`META_APP_ID`, novo `META_EMBEDDED_SIGNUP_CONFIG_ID`) no mesmo molde de `lib/channels/meta/app.ts`; env nova em `.env.example` + `lib/env.ts`.
- `graphBaseUrl()`/`graphVersion()` existentes para toda chamada à Graph.
- Prova pela tela (DoD 12): a janela real da Meta não roda em CI; a prova automatizada usa SDK simulado + Graph apontada para receptor local (`META_GRAPH_BASE_URL`); a prova real é manual com o app SOLUTCRM, registrada em `evidence/`.

## Abordagens consideradas

1. **SDK do Facebook na própria tela de Conexões** — escolhida. Fluxo documentado pela Meta, menos peças; exige domínio do CRM liberado no "Login do Facebook para Empresas" e o script `connect.facebook.net` carregável.
2. Mesma janela numa página própria do CRM aberta em popup (modelo Scale4) — mesmo resultado, isola o SDK; peça a mais. Fica como plano B se o SDK atrapalhar.
3. OAuth por redirect sem SDK — descartada: a Meta não devolve qual número/WABA foi escolhido.

## Decisões tomadas pelo designer (revisáveis)

- **Token gravado:** o token de usuário do sistema de integração de negócio que a troca do `code` devolve. A Meta o documenta como de longa duração (não expira em 60 dias). Mesmo assim, a falha de envio por token inválido (código 190) abre aviso na Central, que é o laço que impede o canal de morrer em silêncio.
- **Reconectar:** o mesmo número na mesma organização atualiza a sessão existente e troca o token. O mesmo número em outra organização é recusado pelo índice único da 0165, com mensagem clara na tela.
- **Falha no meio:** se a troca do `code` deu certo, a sessão é gravada. Webhook e `/register` são etapas idempotentes, com o desfecho gravado e o botão "tentar de novo" (o webhook já segue esse padrão; o `/register` ganha o mesmo). Se a troca falhar, nada é gravado e o usuário recomeça.
- **PIN de duas etapas (só número novo):** gerado pelo servidor, guardado cifrado na sessão e revelado sob demanda ao `admin` da organização, com audit. Sem o PIN, o cliente não consegue migrar o número depois.
- **Webhook do app:** continua como hoje. O token de verificação fica no Admin e cada número recebe o override automático. O fluxo novo não mexe no webhook do app.
- **Um `config_id` só:** a configuração do Cadastro incorporado na Meta é criada com coexistência habilitada. A escolha entre número novo e coexistência acontece dentro da janela.
- **CSP:** o app hoje não define `script-src`, então o SDK carrega sem ajuste. Se uma CSP entrar depois, ela tem que permitir `connect.facebook.net` e `*.facebook.com`.

## Deixado para quem constrói

- Nome e forma exata da rota nova (sugestão: `POST /api/v1/channels/official/embedded-signup` com `{ code, phone_number_id, waba_id }`), e se o `POST` manual atual é mantido como API (sem tela) ou removido.
- Texto de ajuda em Admin explicando onde achar App ID e config_id no painel da Meta e o domínio a liberar.
- Como tratar a mensagem `WA_EMBEDDED_SIGNUP` com evento `CANCEL`/`ERROR`.
