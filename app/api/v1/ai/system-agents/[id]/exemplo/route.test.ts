// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

import { AGENT_ID, ORG_ID, makeAdmin, mockPapel, type Op } from "../../test-helpers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ctx = { params: Promise.resolve({ id: AGENT_ID }) };
const URL_ = `http://localhost/api/v1/ai/system-agents/${AGENT_ID}/exemplo`;

function setup(existe = true, media: unknown = {}) {
  const a = makeAdmin((op: Op) => {
    if (op.table !== "system_agents") return {};
    if (op.op === "update") return { data: null };
    return { data: existe ? { id: AGENT_ID, media_settings: media } : null };
  });
  const upload = vi.fn(async () => ({ error: null }));
  const remove = vi.fn(async () => ({ error: null }));
  const from = vi.fn(() => ({ upload, remove }));
  (a.client as unknown as { storage: unknown }).storage = { from };
  vi.mocked(createAdminClient).mockReturnValue(a.client as never);
  return { a, upload, remove, from };
}

const MAGICOS = {
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  jpg: [0xff, 0xd8, 0xff, 0xe0],
  webp: [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31],
} as const;
function bytes(k: keyof typeof MAGICOS, total = 32) {
  const b = new Uint8Array(total);
  b.set(MAGICOS[k]);
  return b;
}

function envio(tipo: string, arquivo: File | null) {
  const fd = new FormData();
  fd.set("tipo", tipo);
  if (arquivo) fd.set("arquivo", arquivo);
  return new NextRequest(URL_, { method: "POST", body: fd });
}

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/ai/system-agents/:id/exemplo", () => {
  it("foto png: sobe no caminho da org/agente, grava exemplo_path e audita", async () => {
    mockPapel("admin");
    const s = setup();
    const { POST } = await import("./route");
    const res = await POST(envio("foto", new File([bytes("png")], "x.png", { type: "image/png" })), ctx);
    expect(res.status).toBe(201);
    const path = `${ORG_ID}/system-agents/${AGENT_ID}/foto-exemplo.png`;
    expect(s.from).toHaveBeenCalledWith("internal-media");
    expect(s.upload).toHaveBeenCalledWith(path, expect.anything(), expect.objectContaining({ contentType: "image/png" }));
    const up = s.a.ops.find((o) => o.op === "update");
    expect(up?.payload).toEqual({
      media_settings: { foto: { ativo: false, origem: "equipe", instrucao: "", exemplo_path: path } },
    });
    expect(up?.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
    expect(((await res.json()) as { data: { exemplo_path: string } }).data.exemplo_path).toBe(path);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "system_agent.example_uploaded" }));
  });

  it("MIME errado para o tipo → 415 e nada sobe (pdf como foto; png como documento)", async () => {
    mockPapel("admin");
    const s = setup();
    const { POST } = await import("./route");
    expect((await POST(envio("foto", new File([new Uint8Array(1)], "x.pdf", { type: "application/pdf" })), ctx)).status).toBe(415);
    expect((await POST(envio("documento", new File([new Uint8Array(1)], "x.png", { type: "image/png" })), ctx)).status).toBe(415);
    expect(s.upload).not.toHaveBeenCalled();
  });

  it("conteúdo que não é o que o MIME declara (HTML como png, png como pdf) → 415", async () => {
    mockPapel("admin");
    const s = setup();
    const { POST } = await import("./route");
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect((await POST(envio("foto", new File([html], "x.png", { type: "image/png" })), ctx)).status).toBe(415);
    expect((await POST(envio("documento", new File([bytes("png")], "x.pdf", { type: "application/pdf" })), ctx)).status).toBe(415);
    expect(s.upload).not.toHaveBeenCalled();
  });

  it("a extensão vem do conteúdo: webp e pdf válidos sobem", async () => {
    mockPapel("admin");
    const s = setup();
    const { POST } = await import("./route");
    expect((await POST(envio("foto", new File([bytes("webp")], "x.bin", { type: "image/webp" })), ctx)).status).toBe(201);
    expect(s.upload.mock.calls[0]?.[0]).toMatch(/foto-exemplo\.webp$/);
    expect((await POST(envio("documento", new File([bytes("pdf")], "x.bin", { type: "application/pdf" })), ctx)).status).toBe(201);
  });

  it("content-length acima do teto → 413 sem ler o corpo", async () => {
    mockPapel("admin");
    const s = setup();
    const { POST } = await import("./route");
    const req = new NextRequest(URL_, { method: "POST", headers: { "content-length": String(11 * 1024 * 1024) }, body: new FormData() });
    expect((await POST(req, ctx)).status).toBe(413);
    expect(s.upload).not.toHaveBeenCalled();
  });

  it("mais de 10 MB → 413", async () => {
    mockPapel("admin");
    const s = setup();
    const { POST } = await import("./route");
    const grande = new File([(() => { const g = bytes("pdf", 10 * 1024 * 1024 + 1); return g; })()], "x.pdf", { type: "application/pdf" });
    expect((await POST(envio("documento", grande), ctx)).status).toBe(413);
    expect(s.upload).not.toHaveBeenCalled();
  });

  it("tipo inválido → 422; sem arquivo → 422", async () => {
    mockPapel("admin");
    setup();
    const { POST } = await import("./route");
    expect((await POST(envio("audio", new File([new Uint8Array(1)], "x.png", { type: "image/png" })), ctx)).status).toBe(422);
    expect((await POST(envio("foto", null), ctx)).status).toBe(422);
  });

  it("agente de outra organização → 404 e nada sobe; consulta filtra a org", async () => {
    mockPapel("admin");
    const s = setup(false);
    const { POST } = await import("./route");
    const res = await POST(envio("foto", new File([bytes("png")], "x.png", { type: "image/png" })), ctx);
    expect(res.status).toBe(404);
    expect(s.upload).not.toHaveBeenCalled();
    expect(s.a.ops[0]?.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
  });

  it("manager → 403", async () => {
    mockPapel("manager");
    setup();
    const { POST } = await import("./route");
    const res = await POST(envio("foto", new File([bytes("png")], "x.png", { type: "image/png" })), ctx);
    expect(res.status).toBe(403);
  });

  it("trocar png por jpg remove o arquivo antigo", async () => {
    mockPapel("admin");
    const antigo = `${ORG_ID}/system-agents/${AGENT_ID}/foto-exemplo.png`;
    const s = setup(true, { foto: { ativo: true, origem: "lead", instrucao: "i", exemplo_path: antigo } });
    const { POST } = await import("./route");
    await POST(envio("foto", new File([bytes("jpg")], "x.jpg", { type: "image/jpeg" })), ctx);
    expect(s.remove).toHaveBeenCalledWith([antigo]);
    const up = s.a.ops.find((o) => o.op === "update")?.payload as { media_settings: { foto: { origem: string; instrucao: string } } };
    expect(up.media_settings.foto.origem).toBe("lead");
    expect(up.media_settings.foto.instrucao).toBe("i");
  });
});

describe("DELETE /api/v1/ai/system-agents/:id/exemplo", () => {
  it("remove o arquivo, zera exemplo_path e audita", async () => {
    mockPapel("admin");
    const path = `${ORG_ID}/system-agents/${AGENT_ID}/documento-exemplo.pdf`;
    const s = setup(true, { documento: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: path } });
    const { DELETE } = await import("./route");
    const res = await DELETE(new NextRequest(`${URL_}?tipo=documento`, { method: "DELETE" }), ctx);
    expect(res.status).toBe(200);
    expect(s.remove).toHaveBeenCalledWith([path]);
    expect(s.a.ops.find((o) => o.op === "update")?.payload).toEqual({
      media_settings: { documento: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null } },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "system_agent.example_removed" }));
  });

  it("tipo ausente → 422", async () => {
    mockPapel("admin");
    setup();
    const { DELETE } = await import("./route");
    expect((await DELETE(new NextRequest(URL_, { method: "DELETE" }), ctx)).status).toBe(422);
  });
});

describe("exemplo — banco sem a migration 9133", () => {
  it("POST → 409 com a instrução de atualizar o banco", async () => {
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.table !== "system_agents") return {};
      return { error: { code: "42703", message: "column system_agents.media_settings does not exist" } };
    });
    (a.client as unknown as { storage: unknown }).storage = { from: vi.fn(() => ({ upload: vi.fn(), remove: vi.fn() })) };
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { POST } = await import("./route");
    const res = await POST(envio("foto", new File([bytes("png")], "x.png", { type: "image/png" })), ctx);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("Atualize o banco: rode a migration 9133");
  });
});

