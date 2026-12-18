import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const appDaMeta = vi.fn();
const cadastroIncorporado = vi.fn();
vi.mock("@/lib/channels/meta/app", () => ({ appDaMeta: () => appDaMeta() }));
vi.mock("./cadastro-incorporado", () => ({ cadastroIncorporado: () => cadastroIncorporado() }));

import { logger } from "@/lib/logger";
import { gerarPin, registrarNumeroNaCloudApi, trocarCodePorToken } from "./cadastro-incorporado-graph";

const fetchMock = vi.fn();
const spies: Array<ReturnType<typeof vi.spyOn>> = [];

function resposta(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  appDaMeta.mockResolvedValue({ appSecret: "segredo-app", verifyToken: null });
  cadastroIncorporado.mockResolvedValue({ appId: "111", configId: "222" });
  for (const m of ["info", "warn", "error", "debug"] as const) {
    spies.push(vi.spyOn(logger, m).mockImplementation(() => undefined));
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  spies.splice(0).forEach((s) => s.mockRestore());
});

function nadaVazouNoLog(...segredos: string[]) {
  const visto = JSON.stringify(spies.flatMap((s) => s.mock.calls));
  for (const s of segredos) expect(visto).not.toContain(s);
}

describe("trocarCodePorToken", () => {
  it("devolve o access_token", async () => {
    fetchMock.mockResolvedValue(resposta(200, { access_token: "TOKEN-X" }));
    expect(await trocarCodePorToken("CODE-Y")).toEqual({ ok: true, token: "TOKEN-X" });
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain("/oauth/access_token?");
    expect(url).toContain("client_id=111");
    expect(url).toContain("code=CODE-Y");
    nadaVazouNoLog("TOKEN-X", "CODE-Y", "segredo-app");
  });

  it("Graph 400 devolve a mensagem da Meta", async () => {
    fetchMock.mockResolvedValue(
      resposta(400, { error: { message: "Invalid verification code format." } }),
    );
    expect(await trocarCodePorToken("CODE-Y")).toEqual({
      ok: false,
      motivo: "Invalid verification code format.",
    });
    nadaVazouNoLog("CODE-Y", "segredo-app");
  });

  it("sem appSecret não chama a rede", async () => {
    appDaMeta.mockResolvedValue({ appSecret: null, verifyToken: null });
    expect(await trocarCodePorToken("c")).toEqual({
      ok: false,
      motivo: "App da Meta não configurado nesta instalação",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sem appId não chama a rede", async () => {
    cadastroIncorporado.mockResolvedValue({ appId: null, configId: null });
    expect((await trocarCodePorToken("c")).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resposta 200 sem access_token é falha", async () => {
    fetchMock.mockResolvedValue(resposta(200, {}));
    expect((await trocarCodePorToken("c")).ok).toBe(false);
  });

  it("rede caída vira motivo, sem lançar nem vazar a URL", async () => {
    fetchMock.mockRejectedValue(new Error("boom"));
    const r = await trocarCodePorToken("CODE-Y");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("CODE-Y");
    nadaVazouNoLog("CODE-Y", "segredo-app");
  });
});

describe("registrarNumeroNaCloudApi", () => {
  it("200 é ok e manda o corpo certo", async () => {
    fetchMock.mockResolvedValue(resposta(200, { success: true }));
    expect(await registrarNumeroNaCloudApi({ phoneNumberId: "999", token: "TOK", pin: "123456" })).toEqual({
      ok: true,
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string>; body: string }];
    expect(String(url)).toMatch(/\/999\/register$/);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer TOK");
    expect(JSON.parse(init.body)).toEqual({ messaging_product: "whatsapp", pin: "123456" });
    nadaVazouNoLog("TOK", "123456");
  });

  it("400 devolve o motivo", async () => {
    fetchMock.mockResolvedValue(
      resposta(400, { error: { message: "Invalid parameter", error_data: { details: "PIN já definido" } } }),
    );
    expect(await registrarNumeroNaCloudApi({ phoneNumberId: "999", token: "TOK", pin: "123456" })).toEqual({
      ok: false,
      motivo: "PIN já definido",
    });
    nadaVazouNoLog("TOK", "123456");
  });
});

describe("gerarPin", () => {
  it("tem 6 dígitos", () => {
    for (let i = 0; i < 50; i++) expect(gerarPin()).toMatch(/^\d{6}$/);
  });
});
