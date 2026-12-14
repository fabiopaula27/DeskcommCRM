---
impacto: capacidade_nova
secao: adicionado
titulo: E-mails de acesso com o nome e o logo da sua marca
---

Os seis e-mails de acesso (confirmar cadastro, redefinir senha, troca de e-mail, link
de acesso, convite e código de verificação) agora têm modelo próprio com a marca da
instalação, servido pelo CRM em `/email-templates/<modelo>`, e passo a passo em
`docs/runbooks/emails-com-a-marca.md`.

Para receber os quatro modelos novos, quem opera um Supabase próprio precisa definir no
serviço de login `GOTRUE_MAILER_TEMPLATES_EMAIL_CHANGE`, `GOTRUE_MAILER_TEMPLATES_MAGIC_LINK`,
`GOTRUE_MAILER_TEMPLATES_INVITE` e `GOTRUE_MAILER_TEMPLATES_REAUTHENTICATION` (e os
`GOTRUE_MAILER_SUBJECTS_*` correspondentes). Sem isso nada quebra: esses e-mails seguem
com o modelo padrão do Supabase.
