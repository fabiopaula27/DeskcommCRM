import { beforeEach, describe, expect, it, vi } from "vitest";

const validar = vi.fn();
const cifrar = vi.fn();
const registrar = vi.fn();
const insert = vi.fn();
const reativar = vi.fn();
const resolverAviso = vi.fn();
let existente: Record<string, unknown> | null = null;

vi.mock("@/lib/channels/meta/validate-credentials", () => ({
  validateMetaCredentials: (...a: unknown[]) => validar(...a),
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: (...a: unknown[]) => cifrar(...a),
}));
vi.mock("@/lib/channels/reactivate", () => ({
  reactivateChannelSession: (...a: unknown[]) => reativar(...a),
}));
vi.mock("@/lib/channels/meta/webhook-da-sessao", () => ({
  COLUNAS_DO_DESFECHO_DO_WEBHOOK: "x",
  registrarWebhookDaSessao: (...a: unknown[]) => registrar(...a),
}));
vi.mock("@/lib/channels/meta/token-invalido", () => ({
  resolverAvisoDeTokenInvalido: (...a: unknown[]) => resolverAviso(...a),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      // busca do canal existente: nenhum
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: existente, error: null }) }) }),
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
    existente = null;
    validar.mockResolvedValue({ ok: true, displayPhoneNumber: "+55 11 99999-0000", verifiedName: "Loja" });
    cifrar.mockResolvedValue("cifrado");
    registrar.mockResolvedValue({ registrado: true, url: "u", erro: null, em: "2026-12-18T00:00:00Z" });
  });

  const INDICE = 'duplicate key value violates unique constraint "channel_sessions_meta_phone_number_id_ativo_unique"';

  it("23505 do índice da 0165 no insert vira 409 phone_number_in_use", async () => {
    insert.mockResolvedValue({ data: null, error: { code: "23505", message: INDICE } });
    const r = await conectarCanalOficial(entrada);
    expect(r).toMatchObject({ ok: false, status: 409, code: "phone_number_in_use" });
    expect(registrar).not.toHaveBeenCalled();
  });

  it("23505 de OUTRA unicidade não é phone_number_in_use — segue para o 500", async () => {
    insert.mockResolvedValue({
      data: null,
      error: { code: "23505", message: 'duplicate key value violates unique constraint "channel_sessions_org_phone_unique"' },
    });
    const r = await conectarCanalOficial(entrada);
    expect(r).toMatchObject({ ok: false, status: 500, code: "internal_error" });
  });

  it("23505 do índice da 0165 no caminho de reativação/update também vira 409", async () => {
    existente = { id: "s-0", webhook_path_token: "tok", display_name: "Loja", archived_at: null };
    reativar.mockResolvedValue({ error: { code: "23505", message: INDICE }, schemaOutdated: false, reactivated: false });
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

  it("conexão bem-sucedida resolve o aviso de token inválido daquela sessão (laço fechado)", async () => {
    insert.mockResolvedValue({ data: { id: "s-1", webhook_path_token: "tok" }, error: null });
    await conectarCanalOficial(entrada);
    expect(resolverAviso).toHaveBeenCalledWith(expect.anything(), { organizationId: "org-1", channelSessionId: "s-1" });
  });

  it("reconexão (update) também resolve o aviso", async () => {
    existente = { id: "s-0", webhook_path_token: "tok", display_name: "Loja", archived_at: null };
    reativar.mockResolvedValue({ error: null, schemaOutdated: false, reactivated: false });
    await conectarCanalOficial(entrada);
    expect(resolverAviso).toHaveBeenCalledWith(expect.anything(), { organizationId: "org-1", channelSessionId: "s-0" });
  });

  it("falha de conexão não resolve aviso nenhum", async () => {
    insert.mockResolvedValue({ data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "channel_sessions_meta_phone_number_id_ativo_unique"' } });
    await conectarCanalOficial(entrada);
    expect(resolverAviso).not.toHaveBeenCalled();
  });
});
