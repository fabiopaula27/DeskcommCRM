# E-mails com a marca e logo da organização no topo — design

Data: 2026-12-14 · Abordagem A aprovada em conversa ("PODE SEGUIR COM A a").

## Por quê

O dono vende o CRM como SOLUT CRM. Hoje os e-mails chegam com dois remetentes diferentes
("App Gestor <supabase@…>" e "Gestor da Web CRM <nao-respontacrm@…>"), parte deles sem o
cabeçalho da marca, e o corpo diz "Gestor da Web CRM". Quer todos os e-mails com o **mesmo
visual SOLUT CRM** (logo, nome, remetente), **mantendo os textos atuais**. E quer o logo da
organização no canto superior direito, onde hoje aparece "MR".

## Objetivos

1. Todo e-mail que o CRM envia usa a mesma moldura `estruturaDeEmail(marcaDaSaida(...), conteudo)`
   de `lib/email/templates/estrutura.ts` (logo no topo, fundo e tipografia neutros, rodapé
   igual). Hoje ficam de fora e entram: cobrança (`lib/email/templates/cobranca.ts`,
   `lib/cobranca/emails.ts`), aviso de troca de e-mail (`aviso-de-troca-de-email.ts`), alarme
   de gasto de IA (`ai-budget-alarm.tsx`), LGPD (`lib/lgpd/email-delivery.ts`,
   `avisos-do-artigo-12.ts`, `sla-alarm.ts`), relatórios agendados (`lib/relatorios/envio*.ts`),
   onboarding (`app/actions/onboarding/sendOnboardingInvites.ts`) e qualquer outro achado por
   `grep` de envio. Textos e assuntos **não mudam**.
2. E-mails do GoTrue (Supabase Auth) além de confirmação e recuperação também ganham molde com
   a marca: **troca de e-mail, link mágico, convite e reautenticação**, servidos pela mesma rota
   `app/email-templates/[modelo]/route.ts` (que hoje só aceita `confirmation`/`recovery`), com
   o texto padrão do GoTrue traduzido para português.
3. No topo direito da aplicação, o botão do menu do usuário (`components/shell/UserMenu.tsx`)
   mostra o **logo da organização** ativa (o mesmo enviado em Configurações › Marca,
   `organizations.settings.branding.logo_path`). Sem logo, mantém foto/iniciais do usuário.
   Clicar continua abrindo o menu do usuário. *(Chamada minha.)*
4. Passo a passo de configuração para o dono (sem código), entregue junto:
   - Easypanel › serviço Supabase (auth): trocar remetente (`SMTP_ADMIN_EMAIL` /
     `SMTP_SENDER_NAME`, ou `GOTRUE_SMTP_ADMIN_EMAIL` / `GOTRUE_SMTP_SENDER_NAME`) e apontar
     `GOTRUE_MAILER_TEMPLATES_*` + `GOTRUE_MAILER_SUBJECTS_*` dos 6 moldes para
     `https://<dominio>/email-templates/<modelo>`;
   - tela de e-mail do CRM: remetente dos e-mails do sistema;
   - tela de marca da instalação: nome "SOLUT CRM" e logo.

## Não-objetivos

- Editor de texto/assunto por e-mail na tela.
- Mudar o texto dos e-mails.
- E-mail de automação (`lib/automation/actions/send-email.ts`) cujo corpo é do usuário: só
  recebe a moldura se hoje já não for HTML completo do usuário — o builder confere e decide sem
  alterar o conteúdo do usuário.

## Restrições

- Saída sem DOM usa `marcaDaSaida()` (doutrina de marca própria), tema claro, resolvedor nunca
  lança. Nada de nome de marca fixo no código (`tests/unit/branding.test.ts`).
- **LGPD:** e-mails ao titular nomeiam o **controlador** (a organização), nunca o revendedor
  como controlador; a moldura pode levar o logo, mas o texto que diz quem é o controlador não
  muda. O PDF de LGPD continua sem marca.
- Moldes do GoTrue: usar `token_hash` (como os atuais), nunca `{{ .ConfirmationURL }}`; links
  com `&`.
- O logo no topo usa URL assinada/pública que a marca já resolve; falha de carregamento cai
  para as iniciais.

## Abordagens

- **A (escolhida): configuração + código** — moldura única para todos os e-mails do CRM, moldes
  novos do GoTrue, logo no topo, e passo a passo de configuração.
- **B: só configuração** — rápida, mas deixa e-mails com visual diferente. Rejeitada.

## Deixado para quem constrói

- Nomes internos e como passar a marca da organização vs. da instalação para cada e-mail
  (seguir o que `invite.ts` já faz).
- Lista final de e-mails achados por `grep`; o relatório lista cada um e o que mudou.
- Testes: cada e-mail convertido tem teste que confere o logo/nome da marca na moldura e que
  o texto atual continua igual.
