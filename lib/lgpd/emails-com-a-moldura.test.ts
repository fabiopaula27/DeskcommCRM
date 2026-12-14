/**
 * Os e-mails de LGPD saem na moldura de marca (`estruturaDeEmail`) — logo de
 * quem operou o pedido no topo, layout neutro — sem mudar uma palavra: o
 * controlador segue nomeado pelo `marca.nome`, como sempre. (O PDF de LGPD é
 * outra coisa e continua sem marca: `lib/lgpd/pdf-renderer.tsx`.)
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const enviados = vi.hoisted(() => [] as Array<{ subject: string; html: string; text: string }>);
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: vi.fn(async (e: { subject: string; html: string; text: string }) => {
    enviados.push(e);
    return { ok: true, id: "x" };
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.test" } }));
vi.mock("@/lib/instalacao/config", () => ({ valorDaInstalacao: async () => ({ valor: "" }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ error: null }) }),
}));

import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";
import { perfilDoPais } from "@/lib/legal/perfil-do-pais";

import { montarAvisoArt12 } from "./avisos-do-artigo-12";
import { sendExportEmail } from "./email-delivery";
import { triggerSlaAlarm } from "./sla-alarm";
import type { LgpdRequest } from "./types";

const LOGO = "https://cdn.exemplo.test/logo.png";
const comLogo: MarcaDeSaida = {
  nome: "Clínica <b>&",
  logoUrl: LOGO,
  accent: "#336699",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
};
const semLogo: MarcaDeSaida = { ...comLogo, logoUrl: null };

function conferirMoldura(html: string, marca: MarcaDeSaida, idioma: string) {
  expect(html.startsWith("<!doctype html>")).toBe(true);
  expect(html).toContain(`<html lang="${idioma}">`);
  expect(html).toContain(`background:${NEUTROS_DE_SAIDA.fundo}`);
  expect(html).toContain('<div style="max-width:560px;margin:0 auto;padding:32px 24px">');
  if (marca.logoUrl) {
    expect(html).toContain(`<img src="${LOGO}" alt="Clínica &lt;b&gt;&amp;" height="40"`);
  } else {
    expect(html).not.toContain("<img");
  }
  expect(html).not.toContain("<b>&");
}

beforeEach(() => {
  enviados.length = 0;
});

describe("e-mail de exportação LGPD na moldura", () => {
  it.each([
    ["BR", comLogo],
    ["BR", semLogo],
    ["PT", comLogo],
    ["PT", semLogo],
  ] as const)("país %s", async (pais, marca) => {
    await sendExportEmail({
      to: "titular@exemplo.test",
      requestId: "abcdef12-0000",
      signedUrl: "https://s.test/r",
      signedUrlDados: "https://s.test/d",
      expiresAt: new Date("2026-11-01T12:00:00Z"),
      marca,
      perfil: perfilDoPais(pais),
      fuso: "Europe/Lisbon",
    });
    const e = enviados[0]!;
    conferirMoldura(e.html, marca, pais === "BR" ? "pt-BR" : "pt-PT");
    if (pais === "BR") {
      expect(e.subject).toBe("Sua solicitação LGPD #abcdef12");
      expect(e.html).toContain(
        "<p>Sua solicitação de acesso aos dados pessoais (LGPD Art. 18, II) foi processada por <strong>Clínica &lt;b&gt;&amp;</strong>.</p>",
      );
    } else {
      expect(e.subject).toBe("Pedido de acesso aos seus dados pessoais #abcdef12");
      expect(e.html).toContain(
        "<p>O seu pedido de acesso aos dados pessoais foi tratado por <strong>Clínica &lt;b&gt;&amp;</strong>.</p>",
      );
    }
  });
});

describe("aviso do art. 12.º na moldura", () => {
  it.each([comLogo, semLogo])("apagamento (logo: %#)", (marca) => {
    const a = montarAvisoArt12({
      desfecho: "apagamento",
      requestId: "abcdef12-0000",
      marca,
      perfil: perfilDoPais("PT"),
      prazoDeUmMes: new Date("2026-12-01T00:00:00Z"),
      recebidoEm: new Date("2026-11-01T00:00:00Z"),
      agora: new Date("2026-11-10T00:00:00Z"),
      fuso: "Europe/Lisbon",
    });
    conferirMoldura(a.html, marca, "pt-PT");
    expect(a.subject).toBe("O seu pedido de dados pessoais foi atendido #abcdef12");
    expect(a.html).toContain("foi atendido por <strong>Clínica &lt;b&gt;&amp;</strong>");
  });
});

describe("alarme de SLA da LGPD na moldura", () => {
  it.each([comLogo, semLogo])("Brasil (logo: %#)", async (marca) => {
    await triggerSlaAlarm({
      request: {
        id: "22222222-2222-4222-8222-222222222222",
        organization_id: "00000000-0000-4000-8000-00000000000b",
        request_type: "data_request",
        status: "pending",
        attempts: 0,
        received_at: "2026-09-20T12:00:00.000Z",
        due_at: "2026-09-27T12:00:00.000Z",
        request_payload: {},
      } as unknown as LgpdRequest,
      threshold: "data_request_d5",
      organizationDpoEmail: "dpo@empresa.test",
      organizationName: "Empresa <b>&",
      marca,
      country: null,
    });
    const e = enviados[0]!;
    conferirMoldura(e.html, marca, "pt-BR");
    expect(e.html).toContain("A solicitação LGPD <strong>#22222222</strong> de <strong>Empresa &lt;b&gt;&amp;</strong>");
  });
});
