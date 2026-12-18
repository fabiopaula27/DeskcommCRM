import type * as TokenInvalido from "@/lib/channels/meta/token-invalido";
import { beforeEach, describe, expect, it, vi } from "vitest";

const avisar = vi.fn();
let avisoQuebra = false;
vi.mock("@/lib/channels/meta/token-invalido", async (orig) => ({
  ...(await orig<typeof TokenInvalido>()),
  avisarTokenInvalido: (...a: unknown[]) => {
    avisar(...a);
    if (avisoQuebra) throw new Error("aviso quebrou");
    return Promise.resolve("aberto");
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("../meta/credentials", () => ({
  resolveMetaCreds: async () => ({ phoneNumberId: "pn-1", token: "t", graphVersion: "v1", source: "session" }),
  metaCredsFromEnv: () => null,
}));

import { metaCloudAdapter } from "./meta-cloud";

const envelope = {
  organizationId: "org-1",
  sessionRef: "pn-1",
  to: "5511999999999",
  kind: "text",
  body: "oi",
} as never;

function graph(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
}

describe("meta-cloud send — token inválido (190)", () => {
  beforeEach(() => {
    avisar.mockReset();
    avisoQuebra = false;
  });

  it("code 190 abre o aviso e mantém o erro original", async () => {
    graph(401, { error: { code: 190, message: "Error validating access token" } });
    await expect(metaCloudAdapter.send(envelope)).rejects.toThrow(/^meta_190:/);
    expect(avisar).toHaveBeenCalledWith(expect.anything(), { organizationId: "org-1", phoneNumberId: "pn-1" });
  });

  it("outro código não abre aviso", async () => {
    graph(400, { error: { code: 131009, message: "x" } });
    await expect(metaCloudAdapter.send(envelope)).rejects.toThrow(/^meta_131009:/);
    expect(avisar).not.toHaveBeenCalled();
  });

  it("se o aviso lançar, o erro do envio segue sendo o original", async () => {
    avisoQuebra = true;
    graph(401, { error: { code: 190, message: "expired" } });
    await expect(metaCloudAdapter.send(envelope)).rejects.toThrow(/^meta_190:/);
    expect(avisar).toHaveBeenCalledTimes(1);
  });
});
