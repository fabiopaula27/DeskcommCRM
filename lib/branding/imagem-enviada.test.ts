// @vitest-environment node
import { describe, expect, it } from "vitest";

import { caminhoAnteriorDaUrl, lerImagemEnviada } from "./imagem-enviada";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);

function form(conteudo: BlobPart | null, nome = "x.png", tipo = "image/png"): FormData {
  const f = new FormData();
  if (conteudo !== null) f.append("arquivo", new File([conteudo], nome, { type: tipo }));
  return f;
}

describe("lerImagemEnviada", () => {
  it("aceita PNG pelos bytes", async () => {
    const r = await lerImagemEnviada(form(PNG));
    expect(r).toMatchObject({ ok: true, ext: "png", contentType: "image/png" });
  });

  it("aceita JPEG pelos bytes, mesmo com tipo declarado mentiroso", async () => {
    const r = await lerImagemEnviada(form(JPG, "x.png", "image/png"));
    expect(r).toMatchObject({ ok: true, ext: "jpg", contentType: "image/jpeg" });
  });

  it("recusa SVG renomeado para .png", async () => {
    const r = await lerImagemEnviada(form('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));
    expect(r.ok).toBe(false);
  });

  it("recusa HTML renomeado para .png", async () => {
    const r = await lerImagemEnviada(form("<html><script>alert(1)</script></html>"));
    expect(r.ok).toBe(false);
  });

  it("recusa arquivo acima de 512 KB", async () => {
    const grande = new Uint8Array(600 * 1024);
    grande.set(PNG);
    const r = await lerImagemEnviada(form(grande));
    expect(r.ok).toBe(false);
  });

  it("recusa form sem arquivo", async () => {
    const r = await lerImagemEnviada(form(null));
    expect(r.ok).toBe(false);
  });
});

describe("caminhoAnteriorDaUrl", () => {
  const BASE = "https://proj.supabase.co";
  const P = "org/22222222-2222-4222-8222-222222222222/documentos/";
  const NOME = "44444444-4444-4444-8444-444444444444.png";

  it("deriva o caminho da URL pública do próprio prefixo", () => {
    expect(caminhoAnteriorDaUrl(`${BASE}/storage/v1/object/public/brand-logos/${P}${NOME}`, P, BASE)).toBe(`${P}${NOME}`);
  });

  it("ignora URL de outro domínio, mesmo com o mesmo trecho", () => {
    expect(caminhoAnteriorDaUrl(`https://outro.com/storage/v1/object/public/brand-logos/${P}${NOME}`, P, BASE)).toBeNull();
    expect(caminhoAnteriorDaUrl("https://cdn.exemplo.com/logo.png", P, BASE)).toBeNull();
  });

  it("ignora caminho de outro prefixo ou com travessia", () => {
    expect(caminhoAnteriorDaUrl(`${BASE}/storage/v1/object/public/brand-logos/platform/${NOME}`, P, BASE)).toBeNull();
    expect(caminhoAnteriorDaUrl(`${BASE}/storage/v1/object/public/brand-logos/${P}../x/${NOME}`, P, BASE)).toBeNull();
    expect(caminhoAnteriorDaUrl(null, P, BASE)).toBeNull();
  });
});
