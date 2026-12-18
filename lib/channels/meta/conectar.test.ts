import { beforeEach, describe, expect, it, vi } from "vitest";

const validar = vi.fn();
const cifrar = vi.fn();
const registrar = vi.fn();
const insert = vi.fn();

vi.mock("@/lib/channels/meta/validate-credentials", () => ({
  validateMetaCredentials: (...a: unknown[]) => validar(...a),
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: (...a: unknown[]) => cifrar(...a),
}));
vi.mock("@/lib/channels/meta/webhook-da-sessao", () => ({
  COLUNAS_DO_DESFECHO_DO_WEBHOOK: "x",
  registrarWebhookDaSessao: (...a: unknown[]) => registrar(...a),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      // busca do canal existente: nenhum
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      }),
      insert: (...a: unknown[]) => ({
        select: () => ({ maybeSingle: async () => insert(...a) }),
      }),
    }),
  }),
}));

import { conectarCanalOficial } from "./conectar";

const entrada = {
  orgId: "org-1",
  userId: "user-1",
  requestId: "req-1",
  idioma: "pt-BR",
  phoneNumberId: "123456789",
  wabaId: "987654321",
  token: "t".repeat(30),
  base: "https://crm.exemplo.com",
};

describe("conectarCanalOficial", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    validar.mockResolvedValue({ ok: true, displayPhoneNumber: "+55 11 99999-0000", verifiedName: "Loja" });
    cifrar.mockResolvedValue("cifrado");
    registrar.mockResolvedValue({ registrado: true, url: "u", erro: null, em: "2026-12-18T00:00:00Z" });
  });

  it("23505 no insert (índice único da 0165) vira 409 phone_number_in_use", async () => {
    insert.mockResolvedValue({ data: null, error: { code: "23505", message: "duplicate key" } });
    const r = await conectarCanalOficial(entrada);
    expect(r).toMatchObject({ ok: false, status: 409, code: "phone_number_in_use" });
    expect(registrar).not.toHaveBeenCalled();
  });

  it("sucesso devolve id da sessão, token cifrado e desfecho do webhook", async () => {
    insert.mockResolvedValue({ data: { id: "s-1", webhook_path_token: "tok" }, error: null });
    const r = await conectarCanalOficial({ ...entrada, extras: { meta_onboarding_modo: "novo" } });
    expect(r).toMatchObject({ ok: true, channelSessionId: "s-1", tokenCifrado: "cifrado", phoneNumber: "+5511999990000" });
    expect(insert.mock.calls[0]![0]).toMatchObject({ meta_onboarding_modo: "novo", organization_id: "org-1" });
  });
});
