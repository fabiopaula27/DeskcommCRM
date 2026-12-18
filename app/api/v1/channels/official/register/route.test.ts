import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  falharUpdate: vi.fn((_c: Record<string, unknown>) => false),
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  rate: vi.fn(),
  registrar: vi.fn(),
  updates: [] as Record<string, unknown>[],
  linha: null as Record<string, unknown> | null,
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.support }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: h.rate }));
vi.mock("@/lib/channels/meta/cadastro-incorporado-graph", () => ({
  registrarNumeroNaCloudApi: h.registrar,
  gerarPin: (() => {
    let n = 0;
    return () => `65432${n++}`;
  })(),
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (_: unknown, v: string) => `enc(${v})`,
  decryptWebhookSecret: async (_: unknown, v: string) => v.replace(/^enc\((.*)\)$/, "$1"),
}));
vi.mock("@/lib/supabase/admin", () => {
  // Linha única da sessão; `falharUpdate(campos)` decide se o UPDATE devolve erro.
  const cadeia: Record<string, unknown> = {
    _campos: null as Record<string, unknown> | null,
    select: () => ((cadeia._campos = null), cadeia),
    eq: () => cadeia,
    is: () => cadeia,
    maybeSingle: async () => ({ data: h.linha, error: null }),
    update: (campos: Record<string, unknown>) => ((cadeia._campos = campos), cadeia),
    then: (resolve: (v: unknown) => void) => {
      const campos = cadeia._campos as Record<string, unknown>;
      h.updates.push(campos);
      if (h.falharUpdate(campos)) return resolve({ error: { message: "db down" } });
      if (h.linha) Object.assign(h.linha, campos);
      resolve({ error: null });
    },
  };
  return { createAdminClient: () => ({ from: () => cadeia }) };
});

import { POST } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  h.falharUpdate.mockImplementation(() => false);
  h.updates.length = 0;
  h.role.mockResolvedValue({ ok: true, org: { orgId: "org-1" }, user: { id: "u1", idioma: "pt-BR" } });
  h.support.mockResolvedValue(null);
  h.rate.mockResolvedValue({ allowed: true });
  h.registrar.mockResolvedValue({ ok: false, motivo: "Number still in app" });
  h.linha = {
    id: "sess-1",
    meta_phone_number_id: "111",
    meta_token_encrypted: "enc(TOKEN_SECRETO)",
    meta_register_pin_encrypted: null,
  };
});

describe("POST register", () => {
  it("suporte nega → nada chamado", async () => {
    h.support.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await POST()).status).toBe(403);
    expect(h.registrar).not.toHaveBeenCalled();
  });

  it("sem admin → 403", async () => {
    h.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await POST()).status).toBe(403);
  });

  it("idempotente: duas tentativas usam o mesmo PIN", async () => {
    await POST();
    h.registrar.mockResolvedValue({ ok: true });
    const r = await POST();
    const body = await r.json();
    expect(body.data).toEqual({ registrado: true, erro: null });
    const pins = h.registrar.mock.calls.map((c) => c[0].pin);
    expect(pins[0]).toBe(pins[1]);
    expect(h.registrar).toHaveBeenCalledWith(expect.objectContaining({ token: "TOKEN_SECRETO" }));
    expect(JSON.stringify(body)).not.toContain("TOKEN_SECRETO");
    expect(JSON.stringify(body)).not.toContain(pins[0]);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.meta_register_retried" }));
  });

  it("falha devolve erro em pt-BR e grava", async () => {
    const { data } = await (await POST()).json();
    expect(data).toEqual({ registrado: false, erro: "A Meta recusou o registro do número: Number still in app" });
    expect(h.linha?.meta_register_erro).toBe(data.erro);
  });

  it("sem canal → 404", async () => {
    h.linha = null;
    expect((await POST()).status).toBe(404);
  });

  it("falha ao gravar o PIN → Meta não é chamada", async () => {
    h.falharUpdate.mockImplementation((c) => "meta_register_pin_encrypted" in c);
    const { data } = await (await POST()).json();
    expect(h.registrar).not.toHaveBeenCalled();
    expect(data.registrado).toBe(false);
  });

  it("rate limit por organização → 429 com Retry-After", async () => {
    h.rate.mockResolvedValue({ allowed: false });
    const r = await POST();
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("60");
    expect(h.rate).toHaveBeenCalledWith(expect.stringContaining("org-1"), 10, 60);
    expect(h.audit).not.toHaveBeenCalled();
  });
});
