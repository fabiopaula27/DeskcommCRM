import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  rate: vi.fn(),
  linha: null as Record<string, unknown> | null,
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.support }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: h.rate }));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (_: unknown, v: string) => `enc(${v})`,
  decryptWebhookSecret: async (_: unknown, v: string) => v.replace(/^enc\((.*)\)$/, "$1"),
}));
vi.mock("@/lib/supabase/admin", () => {
  const cadeia: Record<string, unknown> = {
    select: () => cadeia,
    eq: () => cadeia,
    is: () => cadeia,
    maybeSingle: async () => ({ data: h.linha, error: null }),
  };
  return { createAdminClient: () => ({ from: () => cadeia }) };
});

import { POST } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  h.role.mockResolvedValue({ ok: true, org: { orgId: "org-1" }, user: { id: "u1", idioma: "pt-BR" } });
  h.support.mockResolvedValue(null);
  h.rate.mockResolvedValue({ allowed: true });
  h.linha = { id: "sess-1", meta_phone_number_id: "111", meta_token_encrypted: "enc(T)", meta_register_pin_encrypted: "enc(424242)" };
});

describe("POST pin", () => {
  it("revela o PIN e audita", async () => {
    const r = await POST();
    expect(r.status).toBe(200);
    expect((await r.json()).data).toEqual({ pin: "424242" });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.meta_pin_revealed", organizationId: "org-1" }));
  });

  it("sem PIN guardado → 404 not_found, sem audit", async () => {
    h.linha!.meta_register_pin_encrypted = null;
    const r = await POST();
    expect(r.status).toBe(404);
    expect((await r.json()).error.code).toBe("not_found");
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("sem admin → 403; suporte nega → nada lido", async () => {
    h.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await POST()).status).toBe(403);
    h.support.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await POST()).status).toBe(403);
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
