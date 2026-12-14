import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";
import { estruturaDeEmail } from "./estrutura";

/**
 * Os dois e-mails de ACESSO — confirmar conta e redefinir senha — no formato
 * que o GoTrue renderiza.
 *
 * ─── POR QUE ISTO É DIFERENTE DE `invite.ts` ────────────────────────────────
 *
 * O convite de time é montado e ENVIADO por nós. Estes dois não: quem os
 * renderiza e envia é o GoTrue, um processo de terceiro. Nós só entregamos o
 * MOLDE, e ele preenche `{{ .RedirectTo }}` e `{{ .TokenHash }}` na hora do
 * envio. Por isso a saída aqui é uma string de template Go, não um e-mail
 * pronto — e por isso as chaves duplas NÃO passam por escape: elas são sintaxe
 * do renderizador, não dado.
 *
 * ─── POR QUE `token_hash` E NÃO `{{ .ConfirmationURL }}` ────────────────────
 *
 * O modelo PADRÃO do GoTrue linka para `/auth/v1/verify`, que devolve um `code`
 * PKCE. O verificador desse code vive num cookie `SameSite=Strict`
 * (`lib/supabase/server.ts`), e clique vindo de webmail é navegação
 * cross-site: o cookie não viaja, `exchangeCodeForSession` falha, e a conta é
 * confirmada sem que a sessão feche. `token_hash` não depende de cookie nenhum.
 *
 * Medido numa instalação self-hosted em 2026-09-10: com o modelo padrão, o
 * `api_audit_log` registrava `auth.email_link_rejected` com
 * `"PKCE code verifier not found in storage"`; com estes moldes, o mesmo fluxo
 * fecha a sessão.
 *
 * ─── `&`, NUNCA `?` ────────────────────────────────────────────────────────
 *
 * `.RedirectTo` já chega com `?type=` embutido — `signUp.ts` e
 * `requestPasswordReset.ts` o anexam de propósito, porque é o único jeito de o
 * `type` sobreviver ao hop pelo GoTrue no outro formato. Um `?` aqui duplicaria
 * o separador e o parser de URL do browser pararia de reconhecer `token_hash`.
 */

export type ModeloDeAcesso =
  | "confirmation"
  | "recovery"
  | "email_change"
  | "magic_link"
  | "invite"
  | "reauthentication";

export const MODELOS_DE_ACESSO: readonly ModeloDeAcesso[] = [
  "confirmation",
  "recovery",
  "email_change",
  "magic_link",
  "invite",
  "reauthentication",
];

/**
 * Os quatro modelos além de confirmar conta e redefinir senha. Aqui não há
 * `.RedirectTo` com `?type=` embutido (o GoTrue só o anexa nos dois fluxos de
 * cadastro/recuperação), então o link é montado a partir de `.SiteURL` com o
 * `type` explícito — e ainda `&`, porque `token_hash` já abriu a query.
 * `reauthentication` não tem link: o GoTrue manda um código de 6 dígitos.
 */
const TIPO_NO_LINK: Partial<Record<ModeloDeAcesso, string>> = {
  email_change: "email_change",
  magic_link: "magiclink",
  invite: "invite",
};

/** O texto de cada modelo. Assunto entra no `GOTRUE_MAILER_SUBJECTS_*`. */
const COPIA: Record<ModeloDeAcesso, { assunto: (marca: string) => string; titulo: string; corpo: (marca: string) => string; botao: string; rodape: string }> = {
  confirmation: {
    assunto: (marca) => `Confirme seu e-mail · ${marca}`,
    titulo: "Confirme seu e-mail",
    corpo: (marca) =>
      `Sua conta no ${marca} está quase pronta. Clique no botão abaixo para confirmar seu e-mail e ativar sua conta.`,
    botao: "Confirmar e-mail",
    rodape: "Se você não criou esta conta, ignore este e-mail.",
  },
  recovery: {
    assunto: (marca) => `Redefinir sua senha · ${marca}`,
    titulo: "Redefinir sua senha",
    corpo: (marca) =>
      `Recebemos um pedido para redefinir a senha da sua conta no ${marca}. Clique no botão abaixo para escolher uma nova.`,
    botao: "Definir nova senha",
    rodape:
      "Se não foi você quem pediu, ignore este e-mail — sua senha continua a mesma.",
  },
  email_change: {
    assunto: (marca) => `Confirme seu novo e-mail · ${marca}`,
    titulo: "Confirme seu novo e-mail",
    corpo: (marca) =>
      `Recebemos um pedido para trocar o e-mail da sua conta no ${marca}. Clique no botão abaixo para confirmar o novo endereço.`,
    botao: "Confirmar novo e-mail",
    rodape: "Se não foi você quem pediu, ignore este e-mail — o endereço da conta continua o mesmo.",
  },
  magic_link: {
    assunto: (marca) => `Seu link de acesso · ${marca}`,
    titulo: "Seu link de acesso",
    corpo: (marca) => `Clique no botão abaixo para entrar na sua conta no ${marca}. O link vale uma única vez.`,
    botao: "Entrar",
    rodape: "Se você não pediu para entrar, ignore este e-mail.",
  },
  invite: {
    assunto: (marca) => `Você foi convidado · ${marca}`,
    titulo: "Você foi convidado",
    corpo: (marca) => `Você recebeu um convite para entrar no ${marca}. Clique no botão abaixo para aceitá-lo.`,
    botao: "Aceitar convite",
    rodape: "Se você não esperava este convite, ignore este e-mail.",
  },
  reauthentication: {
    assunto: (marca) => `Código de verificação · ${marca}`,
    titulo: "Código de verificação",
    corpo: (marca) =>
      `Use o código abaixo para confirmar a operação na sua conta no ${marca}.`,
    botao: "",
    rodape: "Se não foi você quem pediu, ignore este e-mail e não compartilhe o código.",
  },
};

export function assuntoDoModelo(modelo: ModeloDeAcesso, marca: MarcaDeSaida): string {
  return COPIA[modelo].assunto(marca.nome);
}

/**
 * O molde, com a marca da INSTALAÇÃO já aplicada.
 *
 * Estilo inline apenas e zero asset externo além do logo, pelas mesmas razões
 * de `invite.ts` — inclusive a dimensão no atributo, que o Outlook desktop
 * exige porque descarta `height` de style em imagem.
 */
export function montarTemplateDeAcesso(modelo: ModeloDeAcesso, marca: MarcaDeSaida): string {
  const t = COPIA[modelo];

  if (modelo === "reauthentication") {
    return estruturaDeEmail(marca, `    <h1 style="font-size:22px;line-height:1.3;margin:0 0 16px;color:${NEUTROS_DE_SAIDA.texto}">
      ${escapeHtml(t.titulo)}
    </h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5">
      ${escapeHtml(t.corpo(marca.nome))}
    </p>
    <p style="margin:24px 0;font-size:28px;font-weight:700;letter-spacing:6px;font-family:ui-monospace,Menlo,Consolas,monospace;color:${NEUTROS_DE_SAIDA.texto}">
      {{ .Token }}
    </p>
    <p style="margin:24px 0 0;font-size:13px;color:${NEUTROS_DE_SAIDA.suave}">
      ${escapeHtml(t.rodape)}
    </p>`);
  }

  // As chaves duplas ficam CRUAS de propósito: o GoTrue as substitui.
  const tipo = TIPO_NO_LINK[modelo];
  const destino = tipo
    ? `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=${tipo}`
    : "{{ .RedirectTo }}&token_hash={{ .TokenHash }}";

  return estruturaDeEmail(marca, `    <h1 style="font-size:22px;line-height:1.3;margin:0 0 16px;color:${NEUTROS_DE_SAIDA.texto}">
      ${escapeHtml(t.titulo)}
    </h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5">
      ${escapeHtml(t.corpo(marca.nome))}
    </p>
    <p style="margin:24px 0">
      <a href="${destino}" style="display:inline-block;padding:12px 24px;background:${marca.accent};color:${marca.accentFg};border-radius:6px;text-decoration:none;font-weight:600">
        ${escapeHtml(t.botao)}
      </a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:${NEUTROS_DE_SAIDA.suave}">
      Ou copie e cole este link no navegador:<br>
      <span style="word-break:break-all;color:${marca.accent}">${destino}</span>
    </p>
    <p style="margin:24px 0 0;font-size:13px;color:${NEUTROS_DE_SAIDA.suave}">
      ${escapeHtml(t.rodape)}
    </p>`);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
