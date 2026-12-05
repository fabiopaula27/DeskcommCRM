import { beforeEach, describe, expect, it, vi } from "vitest";

import { caminhoDaFotoInterna } from "./foto-interna";

const readFile = vi.fn();
vi.mock("node:fs/promises", () => ({ readFile: (...a: unknown[]) => readFile(...a), default: { readFile: (...a: unknown[]) => readFile(...a) } }));
vi.mock("@/lib/curso/servir", () => ({ servirCurso: async () => new Response("<p>ok</p>", { status: 200 }) }));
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
    readFile.mockReset();
  });
  const ctx = (arquivo: string) => ({ params: Promise.resolve({ arquivo }) });
  const req = new Request("http://localhost/curso/equipe/capturas/x");

  it("404 quando curso-equipe/ não existe no disco", async () => {
    requirePlatformAdmin.mockResolvedValue({});
    readFile.mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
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

describe("GET /curso/equipe/capturas/[arquivo] com a foto no disco", () => {
  it("200 com o tipo da extensão e cache privado", async () => {
    requirePlatformAdmin.mockResolvedValue({});
    readFile.mockResolvedValue(Buffer.from([1, 2, 3]));
    const { GET } = await import("@/app/curso/equipe/capturas/[arquivo]/route");
    const res = await GET(new Request("http://localhost/x"), {
      params: Promise.resolve({ arquivo: "admin-marca--trocar--p1.jpg" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("GET /curso/equipe", () => {
  it("propaga o redirect do guard", async () => {
    requirePlatformAdmin.mockRejectedValue(new Error("NEXT_REDIRECT"));
    const { GET } = await import("@/app/curso/equipe/route");
    await expect(GET()).rejects.toThrow("NEXT_REDIRECT");
  });
  it("200 privado e sem cache para platform admin", async () => {
    requirePlatformAdmin.mockResolvedValue({});
    const { GET } = await import("@/app/curso/equipe/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
});
