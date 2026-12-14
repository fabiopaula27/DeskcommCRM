# E-mails com a sua marca (passo a passo)

Para quem instalou o Supabase e o CRM no Easypanel e quer que **todos** os e-mails
(confirmar cadastro, redefinir senha, convite, troca de e-mail) cheguem com o nome e o
logo da sua empresa, e não como "App Gestor".

Você vai mexer em três lugares: o **Supabase** (variáveis), o **CRM** (tela de e-mail) e
o **CRM** (tela de marca). Reserve 15 minutos. Troque `SEU_DOMINIO` pelo endereço do seu
CRM (exemplo: `crm.suaempresa.com.br`) e `SUA MARCA` pelo nome da sua empresa.

## Parte 1 — Variáveis do Supabase no Easypanel

Quem manda estes e-mails é o serviço de login do Supabase (o "auth"), não o CRM.

1. Abra o **Easypanel**, entre no projeto do Supabase e clique no serviço **auth**.
2. Abra a aba **Ambiente** (variáveis de ambiente).
3. Acerte o **remetente** (quem aparece como "De"). No template do Supabase do Easypanel os
   nomes são estes:

   ```
   SMTP_ADMIN_EMAIL=contato@suaempresa.com.br
   SMTP_SENDER_NAME=SUA MARCA
   ```

   Se o seu serviço não tiver essas duas e usar o formato direto do GoTrue, os nomes são
   `GOTRUE_SMTP_ADMIN_EMAIL` e `GOTRUE_SMTP_SENDER_NAME`. Use **um** par só (o que já
   existir ali). O e-mail precisa ser de um domínio que o seu servidor de e-mail (SMTP)
   está autorizado a enviar.
4. Cole as variáveis dos **modelos** (o desenho do e-mail, que o CRM entrega já com a sua
   marca). São seis, uma por tipo de e-mail:

   ```
   GOTRUE_MAILER_TEMPLATES_CONFIRMATION=https://SEU_DOMINIO/email-templates/confirmation
   GOTRUE_MAILER_TEMPLATES_RECOVERY=https://SEU_DOMINIO/email-templates/recovery
   GOTRUE_MAILER_TEMPLATES_EMAIL_CHANGE=https://SEU_DOMINIO/email-templates/email_change
   GOTRUE_MAILER_TEMPLATES_MAGIC_LINK=https://SEU_DOMINIO/email-templates/magic_link
   GOTRUE_MAILER_TEMPLATES_INVITE=https://SEU_DOMINIO/email-templates/invite
   GOTRUE_MAILER_TEMPLATES_REAUTHENTICATION=https://SEU_DOMINIO/email-templates/reauthentication
   ```

   Tem de ser o endereço `https://` completo, não um caminho de arquivo.
5. Cole os **assuntos** (a linha de título do e-mail). Escreva o nome da sua empresa no
   lugar de `SUA MARCA`:

   ```
   GOTRUE_MAILER_SUBJECTS_CONFIRMATION="Confirme seu e-mail · SUA MARCA"
   GOTRUE_MAILER_SUBJECTS_RECOVERY="Redefinir sua senha · SUA MARCA"
   GOTRUE_MAILER_SUBJECTS_EMAIL_CHANGE="Confirme seu novo e-mail · SUA MARCA"
   GOTRUE_MAILER_SUBJECTS_MAGIC_LINK="Seu link de acesso · SUA MARCA"
   GOTRUE_MAILER_SUBJECTS_INVITE="Você foi convidado · SUA MARCA"
   GOTRUE_MAILER_SUBJECTS_REAUTHENTICATION="Código de verificação · SUA MARCA"
   ```

   O assunto é fixo no Supabase: ele não acompanha a marca sozinho. Se um dia trocar o
   nome da empresa, volte aqui e atualize.
6. Confira também o endereço do próprio CRM no serviço **auth**: `GOTRUE_SITE_URL` (ou
   `SITE_URL`) tem de ser o endereço público do seu CRM, por exemplo
   `https://solutcrm.gestordaweb.com.br`. Se estiver outro, os links de troca de e-mail,
   link de acesso e convite apontam para o endereço errado.
7. Clique em **Salvar** e depois em **Implantar** (ou **Reiniciar**) no serviço **auth**.
   Espere ele ficar verde.

## Parte 2 — Remetente no CRM

Este é o remetente dos e-mails que o **próprio CRM** envia (avisos, relatórios).

1. Entre no CRM como administrador da instalação e abra **/admin/email**
   (menu de administração › **Servidor de e-mail da instalação**).
2. Preencha **E-mail que aparece como remetente** e **Nome que aparece como remetente**
   (o mesmo nome e e-mail da Parte 1).
3. Clique em **Salvar**.

## Parte 3 — Nome e logo da marca

1. Abra **/admin/marca** (administração › **Marca da instalação**). Este é o nome e o
   logo que aparecem nos e-mails de acesso.
2. Em **Nome do sistema**, escreva o nome da sua empresa.
3. Em **Logo**, envie a imagem. Ela sobe na hora, sem precisar clicar em Salvar.
4. Clique em **Salvar**.
5. A marca chega aos e-mails em até 10 minutos, sem reiniciar nada.

Para a marca de **uma empresa-cliente** (organização), o caminho é
**Configurações › Marca** (/app/settings/marca) dentro dela.

## Como testar cada e-mail

Use um e-mail seu que ainda não tenha conta, e olhe também a pasta de spam.

| E-mail | Como provocar | O que conferir |
|---|---|---|
| Confirmar cadastro | Na tela de login, crie uma conta nova (se o cadastro estiver aberto) | Remetente com o nome da sua marca, assunto "Confirme seu e-mail · SUA MARCA", logo no topo |
| Redefinir senha | Login › **Esqueci minha senha** | Assunto "Redefinir sua senha · SUA MARCA"; o botão abre a tela de nova senha |
| Convite de equipe | Configurações › Equipe › convidar um e-mail novo | Assunto "Você foi convidado · SUA MARCA" |
| Troca de e-mail | Perfil › alterar e-mail | Chega no e-mail novo: "Confirme seu novo e-mail · SUA MARCA" |
| Link de acesso e código | Só aparecem se o login por link ou a reautenticação estiverem em uso | Assuntos "Seu link de acesso" e "Código de verificação" |
| Cobrança | Os e-mails de cobrança do CRM saem pelo remetente da Parte 2; basta qualquer envio de teste da tela **/admin/email** | Nome e e-mail do remetente corretos |

## Se algo der errado

- **Chegou com "App Gestor" ou o desenho antigo:** as variáveis da Parte 1 não foram
  salvas, ou o serviço auth não foi reiniciado.
- **Chegou uma página de login dentro do e-mail:** o endereço do modelo está errado (tem
  de ser `https://SEU_DOMINIO/email-templates/...`). Abra esse endereço no navegador: deve
  aparecer o e-mail desenhado, não a tela de login.
- **Logo não aparece:** confira a Parte 3 e aguarde até 10 minutos.
- **Não chega nada:** o problema é o SMTP do Supabase (usuário, senha, porta), não a marca.
