import { describe, expect, it, vi } from "vitest";

import { baixarLogoParaPdf } from "./logo-para-pdf";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const resposta = (corpo: Uint8Array, tipo: string, ok = true) =>
  ({ ok, headers: new Headers({ "content-type": tipo }), arrayBuffer: async () => corpo.buffer }) as unknown as Response;
const seguro = vi.fn(async () => {});

describe("baixarLogoParaPdf", () => {
  it("imagem https válida vira data URI", async () => {
    const r = await baixarLogoParaPdf("https://exemplo.com/logo.png", { fetch: async () => resposta(PNG, "image/png"), validarDestino: seguro });
    expect(r).toMatch(/^data:image\/png;base64,/);
  });
  it("http, endereço interno ou destino recusado: null, sem baixar", async () => {
    const f = vi.fn();
    expect(await baixarLogoParaPdf("http://exemplo.com/logo.png", { fetch: f, validarDestino: seguro })).toBeNull();
    expect(await baixarLogoParaPdf("https://localhost/logo.png", { fetch: f, validarDestino: seguro })).toBeNull();
    expect(await baixarLogoParaPdf("https://192.168.0.5/logo.png", { fetch: f, validarDestino: seguro })).toBeNull();
    expect(
      await baixarLogoParaPdf("https://interno.exemplo/logo.png", { fetch: f, validarDestino: async () => { throw new Error("unsafe_url:private_ip"); } }),
    ).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it("resposta que não é imagem, erro HTTP, grande demais ou falha de rede: null", async () => {
    expect(await baixarLogoParaPdf("https://e.com/a", { fetch: async () => resposta(PNG, "text/html"), validarDestino: seguro })).toBeNull();
    expect(await baixarLogoParaPdf("https://e.com/a", { fetch: async () => resposta(PNG, "image/png", false), validarDestino: seguro })).toBeNull();
    expect(await baixarLogoParaPdf("https://e.com/a", { fetch: async () => resposta(new Uint8Array(3_000_000), "image/png"), validarDestino: seguro })).toBeNull();
    expect(await baixarLogoParaPdf("https://e.com/a", { fetch: async () => { throw new Error("rede"); }, validarDestino: seguro })).toBeNull();
  });
  it("vazio ou nulo: null", async () => {
    expect(await baixarLogoParaPdf(null)).toBeNull();
    expect(await baixarLogoParaPdf("   ")).toBeNull();
  });
});
