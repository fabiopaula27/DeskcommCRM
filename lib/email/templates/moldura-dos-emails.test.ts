/**
 * Todo e-mail montado por template sai na MESMA moldura (`estruturaDeEmail`):
 * logo da marca no topo quando há, layout neutro, e o texto de sempre.
 *
 * Cada caso mede três coisas: (a) o `<img>` do logo existe só quando
 * `marca.logoUrl` existe; (b) o assunto e o trecho de conteúdo são os de antes
 * da moldura, byte a byte; (c) o nome da marca com `<b>&` sai escapado.
 */
import { describe, expect, it } from "vitest";

import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";

import { buildBudgetAlarmEmail } from "./ai-budget-alarm";
import { buildAvisoDeTrocaDeEmail } from "./aviso-de-troca-de-email";
import { buildEmailDaCobranca } from "./cobranca";

const LOGO = "https://cdn.exemplo.test/logo.png";
const comLogo: MarcaDeSaida = {
  nome: "Revenda <b>&",
  logoUrl: LOGO,
  accent: "#336699",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
};
const semLogo: MarcaDeSaida = { ...comLogo, logoUrl: null };

const MOLDURA = '<div style="max-width:560px;margin:0 auto;padding:32px 24px">';

function conferirMoldura(html: string, marca: MarcaDeSaida, idioma = "pt-BR") {
  expect(html.startsWith("<!doctype html>")).toBe(true);
  expect(html).toContain(`<html lang="${idioma}">`);
  expect(html).toContain(`background:${NEUTROS_DE_SAIDA.fundo}`);
  expect(html).toContain(MOLDURA);
  if (marca.logoUrl) {
    expect(html).toContain(`<img src="${LOGO}" alt="Revenda &lt;b&gt;&amp;" height="40"`);
  } else {
    expect(html).not.toContain("<img");
  }
  expect(html).not.toContain("<b>&");
}

describe("moldura de marca nos e-mails de template", () => {
  it.each([comLogo, semLogo])("cobrança (logo: %#)", (marca) => {
    const e = buildEmailDaCobranca({
      titulo: "Fatura em aberto",
      corpo: "Pague hoje",
      marca,
      botao: { rotulo: "Pagar", href: "https://pagar.test/x" },
      rodape: "Você administra esta empresa.",
      idioma: "es",
    });
    conferirMoldura(e.html, marca, "es");
    expect(e.subject).toBe("Fatura em aberto — Revenda <b>&");
    expect(e.html).toContain(
      `<h1 style="font-size:20px;line-height:1.3;margin:0 0 16px;color:${NEUTROS_DE_SAIDA.texto}">Fatura em aberto</h1>`,
    );
    expect(e.html).toContain(
      `<p style="margin:24px 0 0;font-size:12px;color:${NEUTROS_DE_SAIDA.suave}">Você administra esta empresa. — Revenda &lt;b&gt;&amp;</p>`,
    );
    // Um logo só: a moldura desenha, o template não repete.
    expect(e.html.split("<img").length - 1).toBe(marca.logoUrl ? 1 : 0);
  });

  it.each([comLogo, semLogo])("aviso de troca de e-mail (logo: %#)", (marca) => {
    const e = buildAvisoDeTrocaDeEmail({ marca, data: "01/12/2026 10:00", idioma: "pt-BR" });
    conferirMoldura(e.html, marca);
    expect(e.subject).toBe("O e-mail de login da sua conta foi trocado");
    expect(e.html).toContain(
      `<p style="margin:0 0 16px;font-size:15px;line-height:1.5">O e-mail de login da sua conta foi trocado pelo administrador da plataforma em 01/12/2026 10:00.</p>`,
    );
    expect(e.html.split("<img").length - 1).toBe(marca.logoUrl ? 1 : 0);
  });

  it.each([comLogo, semLogo])("alarme de orçamento de IA (logo: %#)", (marca) => {
    const e = buildBudgetAlarmEmail({
      pct: 80,
      consumedCents: 8000,
      limitCents: 10000,
      orgName: "Loja <b>&",
      dashboardUrl: "https://crm.test/uso",
      marca,
    });
    conferirMoldura(e.html, marca);
    expect(e.subject).toBe("Alerta IA: orçamento atingiu 80.00% — DeskcommCRM");
    expect(e.html).toContain("Organização: <strong>Loja &lt;b&gt;&amp;</strong>");
    expect(e.html).toContain("Orçamento mensal de IA atingiu 80.00%");
    expect(e.html).toContain("Ver dashboard de uso");
  });
});
