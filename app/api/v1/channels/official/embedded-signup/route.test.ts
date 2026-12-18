import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  trocar: vi.fn(),
  registrar: vi.fn(),
  conectar: vi.fn(),
  rate: vi.fn(),
  updates: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.support }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: h.rate }));
vi.mock("@/lib/channels/meta/conectar", () => ({ conectarCanalOficial: h.conectar }));
vi.mock("@/lib/channels/meta/cadastro-incorporado-graph", () => ({
  trocarCodePorToken: h.trocar,
  registrarNumeroNaCloudApi: h.registrar,
  gerarPin: () => "123456",
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: async (_: unknown, v: string) => `enc(${v})`,
  decryptWebhookSecret: async (_: unknown, v: string) => v.replace(/^enc\((.*)\)$/, "$1"),
}));
vi.mock("@/lib/supabase/admin", () => {
  const cadeia = {
    update(campos: Record<string, unknown>) {
      h.updates.push(campos);
      return cadeia;
    },
    eq() {
      return cadeia;
    },
  };
  return { createAdminClient: () => ({ from: () => cadeia }) };
});

import { POST } from "./route";

const TOKEN = "EAAG_token_secreto_da_meta";
const CORPO = { code: "codigo-da-janela-123", phone_number_id: "111", waba_id: "222", modo: "novo" };
const req = (body: unknown) =>
  new NextRequest("https://crm.test/api/v1/channels/official/embedded-signup", {
    method: "POST",
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.updates.length = 0;
  h.role.mockResolvedValue({ ok: true, org: { orgId: "org-1" }, user: { id: "u1", idioma: "pt-BR" } });
  h.support.mockResolvedValue(null);
  h.rate.mockResolvedValue({ allowed: true });
  h.trocar.mockResolvedValue({ ok: true, token: TOKEN });
  h.registrar.mockResolvedValue({ ok: true });
  h.conectar.mockResolvedValue({
    ok: true,
    channelSessionId: "sess-1",
    tokenCifrado: "enc(tok)",
    displayName: "Loja",
    phoneNumber: "+5531",
    webhook: null,
  });
});

describe("POST embedded-signup", () => {
  it("sem admin → 403 e nada chamado", async () => {
    h.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    const r = await POST(req(CORPO));
    expect(r.status).toBe(403);
    expect(h.trocar).not.toHaveBeenCalled();
  });

  it("suporte só-leitura nega → nada chamado", async () => {
    h.support.mockResolvedValue(new Response(null, { status: 403 }));
    const r = await POST(req(CORPO));
    expect(r.status).toBe(403);
    expect(h.role).not.toHaveBeenCalled();
    expect(h.trocar).not.toHaveBeenCalled();
  });

  it("corpo inválido → 422", async () => {
    const r = await POST(req({ ...CORPO, phone_number_id: "abc" }));
    expect(r.status).toBe(422);
    expect(h.trocar).not.toHaveBeenCalled();
  });

  it("rate limit → 429", async () => {
    h.rate.mockResolvedValue({ allowed: false });
    expect((await POST(req(CORPO))).status).toBe(429);
    expect(h.rate).toHaveBeenCalledWith(expect.stringContaining("org-1"), 10, 60);
  });

  it("code ruim → 422 em pt-BR, motivo da Meta só em details, nada gravado", async () => {
    h.trocar.mockResolvedValue({ ok: false, motivo: "Invalid verification code format." });
    const r = await POST(req(CORPO));
    expect(r.status).toBe(422);
    const body = await r.json();
    expect(body.error.message).toMatch(/A Meta não aceitou a autorização da janela/);
    expect(body.error.details.motivo_meta).toBe("Invalid verification code format.");
    expect(h.conectar).not.toHaveBeenCalled();
    expect(h.updates).toEqual([]);
  });

  it("coexistência → sem /register e sem PIN gravado", async () => {
    const r = await POST(req({ ...CORPO, modo: "coexistencia" }));
    expect(r.status).toBe(200);
    expect(h.registrar).not.toHaveBeenCalled();
    expect(h.updates.some((u) => "meta_register_pin_encrypted" in u)).toBe(false);
    expect(h.conectar).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: "org-1", token: TOKEN, extras: { meta_onboarding_modo: "coexistencia" } }),
    );
  });

  it("novo + register ok → PIN cifrado gravado, erro null, audit", async () => {
    const r = await POST(req(CORPO));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.data).toMatchObject({ connected: true, registro: { registrado: true, erro: null } });
    expect(h.updates).toContainEqual(expect.objectContaining({ meta_register_pin_encrypted: "enc(123456)" }));
    expect(h.updates).toContainEqual(expect.objectContaining({ meta_register_erro: null }));
    expect(h.registrar).toHaveBeenCalledWith({ phoneNumberId: "111", token: TOKEN, pin: "123456" });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.meta_embedded_signup_connected",
        metadata: { modo: "novo", phone_number_id: "111" },
      }),
    );
    const texto = JSON.stringify(body);
    expect(texto).not.toContain(TOKEN);
    expect(texto).not.toContain("123456");
    expect(texto).not.toContain("codigo-da-janela");
  });

  it("register falha → conectado, erro gravado e devolvido", async () => {
    h.registrar.mockResolvedValue({ ok: false, motivo: "PIN already set" });
    const r = await POST(req(CORPO));
    expect(r.status).toBe(200);
    const { data } = await r.json();
    expect(data.connected).toBe(true);
    expect(data.registro).toEqual({
      registrado: false,
      erro: "A Meta recusou o registro do número: PIN already set",
    });
    expect(h.updates).toContainEqual(
      expect.objectContaining({ meta_register_erro: "A Meta recusou o registro do número: PIN already set" }),
    );
  });

  it("número em outra organização → 409 phone_number_in_use", async () => {
    h.conectar.mockResolvedValue({ ok: false, status: 409, code: "phone_number_in_use", message: "Número em uso" });
    const r = await POST(req(CORPO));
    expect(r.status).toBe(409);
    expect((await r.json()).error.code).toBe("phone_number_in_use");
    expect(h.registrar).not.toHaveBeenCalled();
    expect(h.updates).toEqual([]);
  });
});
