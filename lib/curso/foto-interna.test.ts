import { beforeEach, describe, expect, it, vi } from "vitest";

import { caminhoDaFotoInterna } from "./foto-interna";

const requirePlatformAdmin = vi.fn();
vi.mock("@/lib/auth/requirePlatformAdmin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

describe("caminhoDaFotoInterna", () => {
  it("recusa travessia de diretório e nomes fora do padrão", () => {
    expect(caminhoDaFotoInterna("../../.env", "/r")).toBeNull();
    expect(caminhoDaFotoInterna("a--b.jpg", "/r")).toBeNull();
    expect(caminhoDaFotoInterna("a--b--c.gif", "/r")).toBeNull();
  });
  it("aceita o nome canônico", () => {
    expect(caminhoDaFotoInterna("admin-marca--trocar--p1.jpg", "/r")).toMatch(
      /admin-marca--trocar--p1\.jpg$/,
    );
  });
});

describe("GET /curso/equipe/capturas/[arquivo]", () => {
  beforeEach(() => {
    requirePlatformAdmin.mockReset();
  });
  const ctx = (arquivo: string) => ({ params: Promise.resolve({ arquivo }) });
  const req = new Request("http://localhost/curso/equipe/capturas/x");

  it("404 quando curso-equipe/ não existe no disco", async () => {
    requirePlatformAdmin.mockResolvedValue({});
    const { GET } = await import("@/app/curso/equipe/capturas/[arquivo]/route");
    const res = await GET(req, ctx("admin-marca--trocar--p1.jpg"));
    expect(res.status).toBe(404);
  });

  it("404 para nome inválido", async () => {
    requirePlatformAdmin.mockResolvedValue({});
    const { GET } = await import("@/app/curso/equipe/capturas/[arquivo]/route");
    const res = await GET(req, ctx("../../.env"));
    expect(res.status).toBe(404);
  });

  it("propaga o redirect de quem não é admin (não devolve 200)", async () => {
    requirePlatformAdmin.mockRejectedValue(
      Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" }),
    );
    const { GET } = await import("@/app/curso/equipe/capturas/[arquivo]/route");
    await expect(GET(req, ctx("admin-marca--trocar--p1.jpg"))).rejects.toThrow("NEXT_REDIRECT");
  });
});
