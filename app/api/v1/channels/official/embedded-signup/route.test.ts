import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  falharUpdate: vi.fn((_c: Record<string, unknown>) => false),
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  trocar: vi.fn(),
  registrar: vi.fn(),
  conectar: vi.fn(),
  rate: vi.fn(),
  pins: 0,
  erroLeitura: false,
  linha: null as Record<string, unknown> | null,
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
  gerarPin: () => (h.pins++ === 0 ? "123456" : "999999"),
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
    maybeSingle: async () =>
      h.erroLeitura ? { data: null, error: { message: "db read down" } } : { data: h.linha, error: null },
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

const TOKEN = "EAAG_token_secreto_da_meta";
const CORPO = { code: "codigo-da-janela-123", phone_number_id: "111", waba_id: "222", modo: "novo" };
const req = (body: unknown) =>
  new NextRequest("https://crm.test/api/v1/channels/official/embedded-signup", {
    method: "POST",
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.falharUpdate.mockImplementation(() => false);
  h.updates.length = 0;
  h.pins = 0;
  h.erroLeitura = false;
  h.linha = { id: "sess-1", meta_phone_number_id: "111", meta_token_encrypted: "enc(t)", meta_register_pin_encrypted: null };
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
    expect((await r.json()).data.registro).toBeNull();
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

  it("reconexão em novo reusa o PIN guardado", async () => {
    await POST(req(CORPO));
    await POST(req(CORPO));
    const pins = h.registrar.mock.calls.map((c) => c[0].pin);
    expect(pins).toEqual(["123456", "123456"]);
  });

  it("falha ao gravar o PIN → Meta não é chamada, erro em pt-BR", async () => {
    h.falharUpdate.mockImplementation((c) => "meta_register_pin_encrypted" in c);
    const { data } = await (await POST(req(CORPO))).json();
    expect(h.registrar).not.toHaveBeenCalled();
    expect(data.connected).toBe(true);
    expect(data.registro.registrado).toBe(false);
    expect(data.registro.erro).toMatch(/Não foi possível guardar o PIN/);
  });

  it("falha ao gravar o desfecho → resposta marca naoSalvo", async () => {
    h.falharUpdate.mockImplementation((c) => "meta_register_erro" in c);
    const { data } = await (await POST(req(CORPO))).json();
    expect(data.registro).toEqual({ registrado: true, erro: null, naoSalvo: true });
  });

  it("reconexão com falha ao LER a sessão → Meta não é chamada e PIN guardado intacto", async () => {
    h.linha!.meta_register_pin_encrypted = "enc(777777)";
    h.erroLeitura = true;
    const { data } = await (await POST(req(CORPO))).json();
    expect(h.registrar).not.toHaveBeenCalled();
    expect(h.updates.some((u) => "meta_register_pin_encrypted" in u)).toBe(false);
    expect(h.linha!.meta_register_pin_encrypted).toBe("enc(777777)");
    expect(data.connected).toBe(true);
    expect(data.registro).toEqual({
      registrado: false,
      erro: "Não foi possível ler a conexão para registrar o número. Use “Tentar de novo”.",
    });
  });

  it("meta_register_em só é carimbado quando o registro deu certo", async () => {
    h.registrar.mockResolvedValue({ ok: false, motivo: "x" });
    await POST(req(CORPO));
    expect(h.updates.some((u) => "meta_register_em" in u)).toBe(false);
    h.updates.length = 0;
    h.registrar.mockResolvedValue({ ok: true });
    await POST(req(CORPO));
    const comEm = h.updates.filter((u) => "meta_register_em" in u);
    expect(comEm).toHaveLength(1);
    expect(comEm[0]).toMatchObject({ meta_register_erro: null });
  });
});
