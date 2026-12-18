import { beforeEach, describe, expect, it, vi } from "vitest";

let resposta: { data: unknown; error: { code: string } | null } = { data: null, error: null };
let lancar = false;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: () => ({
            maybeSingle: async () => {
              if (lancar) throw new Error("boom");
              return resposta;
            },
          }),
        }),
      }),
    }),
  }),
}));

import { invalidarAppDaMeta } from "@/lib/channels/meta/app";
import { cadastroIncorporado, cadastroIncorporadoDoAmbiente } from "./cadastro-incorporado";

beforeEach(() => {
  resposta = { data: null, error: null };
  lancar = false;
  vi.unstubAllEnvs();
  vi.stubEnv("META_APP_ID", "");
  vi.stubEnv("META_EMBEDDED_SIGNUP_CONFIG_ID", "");
  invalidarAppDaMeta();
});

describe("cadastroIncorporadoDoAmbiente", () => {
  it("apara e lê as duas variáveis", () => {
    expect(cadastroIncorporadoDoAmbiente({ META_APP_ID: " 123 ", META_EMBEDDED_SIGNUP_CONFIG_ID: "456" })).toEqual({
      appId: "123",
      configId: "456",
    });
  });
  it("vazio é ausente", () => {
    expect(cadastroIncorporadoDoAmbiente({ META_APP_ID: "  " })).toEqual({ appId: null, configId: null });
  });
});

describe("cadastroIncorporado", () => {
  it("o banco vence o ambiente", async () => {
    vi.stubEnv("META_APP_ID", "1");
    vi.stubEnv("META_EMBEDDED_SIGNUP_CONFIG_ID", "2");
    resposta = { data: { app_id: "9", embedded_signup_config_id: "8" }, error: null };
    expect(await cadastroIncorporado()).toEqual({ appId: "9", configId: "8" });
  });

  it("42P01 (sem a tabela/colunas) cai para o ambiente", async () => {
    vi.stubEnv("META_APP_ID", "1");
    vi.stubEnv("META_EMBEDDED_SIGNUP_CONFIG_ID", "2");
    resposta = { data: null, error: { code: "42P01" } };
    expect(await cadastroIncorporado()).toEqual({ appId: "1", configId: "2" });
  });

  it("só um campo no banco: cada campo cai para o ambiente individualmente", async () => {
    vi.stubEnv("META_APP_ID", "1");
    vi.stubEnv("META_EMBEDDED_SIGNUP_CONFIG_ID", "2");
    resposta = { data: { app_id: "9", embedded_signup_config_id: null }, error: null };
    expect(await cadastroIncorporado()).toEqual({ appId: "9", configId: "2" });
  });

  it("exceção na leitura nunca lança", async () => {
    vi.stubEnv("META_APP_ID", "1");
    lancar = true;
    expect(await cadastroIncorporado()).toEqual({ appId: "1", configId: null });
  });

  it("invalidarAppDaMeta() faz a config nova valer na hora", async () => {
    resposta = { data: { app_id: "9", embedded_signup_config_id: "8" }, error: null };
    expect((await cadastroIncorporado()).appId).toBe("9");
    resposta = { data: { app_id: "77777", embedded_signup_config_id: "8" }, error: null };
    expect((await cadastroIncorporado()).appId).toBe("9"); // memo
    invalidarAppDaMeta();
    expect((await cadastroIncorporado()).appId).toBe("77777");
  });
});
