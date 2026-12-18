import { describe, expect, it, vi } from "vitest";

import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";

import { enviarRelatorio, type DepsDoEnvio } from "./envio";

const comLogo: MarcaDeSaida = {
  nome: "Revenda <b>&",
  logoUrl: "https://cdn.exemplo.test/logo.png",
  accent: "#336699",
  accentFg: "#ffffff",
  origens: { nome: "banco", cor: "banco" },
};
const semLogo: MarcaDeSaida = { ...comLogo, nome: "SOLUTCRM", logoUrl: null };

const periodo = { chave: "diario:2026-11-26", de: "2026-11-26", ate: "2026-11-26", from: "2026-11-26T03:00:00.000Z", to: "2026-11-27T03:00:00.000Z" };

function deps(over: Partial<DepsDoEnvio> = {}): DepsDoEnvio {
  return {
    gerarPdf: vi.fn(async () => Buffer.from("%PDF-1.4 teste")),
    enviarEmail: vi.fn(async () => ({ ok: true })),
    publicarPdf: vi.fn(async () => "https://storage/relatorio.pdf"),
    enviarWhatsapp: vi.fn(async () => undefined),
    ...over,
  };
}

describe("enviar relatório agendado", () => {
  it("manda um e-mail com o PDF anexado e um documento por telefone", async () => {
    const d = deps();
    const r = await enviarRelatorio(d, { emails: ["a@x.com", "b@x.com"], telefones: ["+5516999990000"], periodo, empresa: "Loja", marca: semLogo });
    expect(r).toEqual({ enviado: true, falhas: [], telefonesComFalha: [] });
    // Um e-mail por destinatário: ninguém vê o endereço dos outros.
    expect(d.enviarEmail).toHaveBeenCalledTimes(2);
    const email = vi.mocked(d.enviarEmail).mock.calls[0]![0];
    expect(email.to).toEqual(["a@x.com"]);
    expect(email.attachments[0]!.filename).toBe("SOLUTCRM_Relatorio_26-11-2026_a_26-11-2026.pdf");
    expect(d.enviarWhatsapp).toHaveBeenCalledWith("+5516999990000", "https://storage/relatorio.pdf", "SOLUTCRM_Relatorio_26-11-2026_a_26-11-2026.pdf", expect.any(String));
  });

  it("falha num destino não impede os outros e fica registrada", async () => {
    const d = deps({ enviarWhatsapp: vi.fn(async () => { throw new Error("canal desconectado"); }) });
    const r = await enviarRelatorio(d, { emails: ["a@x.com"], telefones: ["+5516999990000"], periodo, empresa: "Loja", marca: semLogo });
    expect(r.enviado).toBe(true);
    expect(r.falhas).toEqual(["WhatsApp +5516999990000: canal desconectado"]);
    expect(r.telefonesComFalha).toEqual(["+5516999990000"]);
  });

  it("e-mail recusado pelo provedor conta como falha", async () => {
    const d = deps({ enviarEmail: vi.fn(async () => ({ ok: false, error: "not_configured" })) });
    const r = await enviarRelatorio(d, { emails: ["a@x.com"], telefones: [], periodo, empresa: "Loja", marca: semLogo });
    expect(r).toEqual({ enviado: false, falhas: ["E-mail a@x.com: not_configured"], telefonesComFalha: [] });
  });

  it("sem nenhum destino não gera PDF", async () => {
    const d = deps();
    const r = await enviarRelatorio(d, { emails: [], telefones: [], periodo, empresa: "Loja", marca: semLogo });
    expect(r).toEqual({ enviado: false, falhas: ["Nenhum e-mail ou telefone cadastrado."], telefonesComFalha: [] });
    expect(d.gerarPdf).not.toHaveBeenCalled();
  });

  it.each([comLogo, semLogo])("o e-mail sai na moldura da marca, com o texto de sempre (logo: %#)", async (marca) => {
    const d = deps();
    await enviarRelatorio(d, { emails: ["a@x.com"], telefones: [], periodo, empresa: "Loja <b>&", marca });
    const email = vi.mocked(d.enviarEmail).mock.calls[0]![0];
    expect(email.subject).toBe("Relatório de Loja <b>& · 26/11/2026");
    expect(email.html.startsWith("<!doctype html>")).toBe(true);
    expect(email.html).toContain(`background:${NEUTROS_DE_SAIDA.fundo}`);
    expect(email.html).toContain(
      "<p>Olá,</p><p>Segue em anexo o relatório de <strong>Loja b</strong> do período 26/11/2026.</p>",
    );
    if (marca.logoUrl) {
      expect(email.html).toContain('<img src="https://cdn.exemplo.test/logo.png" alt="Revenda &lt;b&gt;&amp;" height="40"');
    } else {
      expect(email.html).not.toContain("<img");
    }
    expect(email.html).not.toContain("<b>&");
  });
});
