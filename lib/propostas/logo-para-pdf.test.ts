import { describe, expect, it, vi } from "vitest";

import { baixarLogoParaPdf } from "./logo-para-pdf";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const resposta = (corpo: Uint8Array, tipo: string, ok = true) =>
  new Response(corpo, { status: ok ? 200 : 500, headers: { "content-type": tipo } });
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
  it("corpo sem fim para de ler ao passar de 2 MB, sem acumular tudo", async () => {
    let lidos = 0;
    const infinito = new ReadableStream<Uint8Array>({
      pull(c) { lidos += 1; c.enqueue(new Uint8Array(500_000)); if (lidos > 100) c.close(); },
    });
    const f = (async () => new Response(infinito, { headers: { "content-type": "image/png" } })) as unknown as typeof fetch;
    expect(await baixarLogoParaPdf("https://x.com/l.png", { fetch: f, validarDestino: async () => {} })).toBeNull();
    expect(lidos).toBeLessThan(10);
  });
  it("content-length acima do limite: null sem ler o corpo", async () => {
    let lido = false;
    const corpo = new ReadableStream<Uint8Array>({ pull(c) { lido = true; c.close(); } }, { highWaterMark: 0 });
    const f = (async () => new Response(corpo, { headers: { "content-type": "image/png", "content-length": "9000000" } })) as unknown as typeof fetch;
    expect(await baixarLogoParaPdf("https://x.com/l.png", { fetch: f, validarDestino: async () => {} })).toBeNull();
    expect(lido).toBe(false);
  });
});
