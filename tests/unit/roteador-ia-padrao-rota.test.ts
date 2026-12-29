/**
 * O classificador do roteador no "Padrão da organização": a mesma régua do
 * agente — só grava com a IA padrão da instalação configurada, e o par próprio
 * (classifier_model/provider) sai.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { PATCH } from "@/app/api/v1/ai/routers/[id]/route";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { lerIaPadrao } from "@/lib/ai/ia-padrao";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/api/auth-dual", () => ({ resolveAuthDual: vi.fn(), tetoDeEscritaDoToken: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/ai/ia-padrao", async (o) => ({
  ...(await o<typeof import("@/lib/ai/ia-padrao")>()),
  lerIaPadrao: vi.fn(),
}));

const ID = "55555555-5555-4555-8555-555555555555";
let gravado: Record<string, unknown> | null;

beforeEach(() => {
  vi.resetAllMocks();
  gravado = null;
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(tetoDeEscritaDoToken).mockResolvedValue(null as never);
  vi.mocked(resolveAuthDual).mockResolvedValue({
    ok: true,
    organizationId: "org",
    actor: { type: "user", id: "u" },
  } as never);
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({
      data: { id: ID, config: { classifier_model: "gpt-5-mini", classifier_provider: "openai" }, fallback_agent_id: null },
      error: null,
    }),
    update: (u: Record<string, unknown>) => {
      gravado = u;
      return { eq: () => ({ eq: async () => ({ error: null }) }) };
    },
  };
  vi.mocked(createAdminClient).mockReturnValue({ from: () => q } as never);
});

const patch = (config: unknown) =>
  PATCH(new NextRequest(`http://x/api/v1/ai/routers/${ID}`, { method: "PATCH", body: JSON.stringify({ config }) }), {
    params: Promise.resolve({ id: ID }),
  });

describe("PATCH roteador — Padrão da organização", () => {
  it("com IA padrão configurada grava a flag e tira o par próprio", async () => {
    vi.mocked(lerIaPadrao).mockResolvedValue({ provider: "anthropic", model: "claude-sonnet-4-6" });
    const r = await patch({ classifier_ia_padrao: true });
    expect(r.status).toBe(200);
    expect(gravado?.config).toMatchObject({ classifier_ia_padrao: true, classifier_model: null, classifier_provider: null });
  });

  it("sem IA padrão configurada recusa e não grava", async () => {
    vi.mocked(lerIaPadrao).mockResolvedValue(null);
    const r = await patch({ classifier_ia_padrao: true });
    expect(r.status).toBe(422);
    expect(gravado).toBeNull();
  });

  it("escolher modelo próprio pela API desliga o Padrão da organização no servidor", async () => {
    const q = vi.mocked(createAdminClient)().from("ai_routers") as unknown as { maybeSingle: () => Promise<unknown> };
    q.maybeSingle = async () => ({
      data: { id: ID, config: { classifier_ia_padrao: true }, fallback_agent_id: null },
      error: null,
    });
    const r = await patch({ classifier_model: "gpt-5-mini", classifier_provider: "openai" });
    expect(r.status).toBe(200);
    expect(gravado?.config).toMatchObject({ classifier_ia_padrao: false, classifier_model: "gpt-5-mini" });
  });

  it("flag não booleana é 422", async () => {
    expect((await patch({ classifier_ia_padrao: "sim" })).status).toBe(422);
  });
});
