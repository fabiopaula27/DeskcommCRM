import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { previaDeAnteriores } from "@/lib/avaliacao-atendimento/anteriores";
import { enfileirarAvaliacoes } from "@/lib/avaliacao-atendimento/enfileirar";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

import { AGENT_ID, ORG_ID, makeAdmin, mockPapel, type Op } from "../../test-helpers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn(() => ({})) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, count: 1, limit: 3, window_sec: 60 })),
}));
vi.mock("@/lib/avaliacao-atendimento/anteriores", async (orig) => ({
  ...(await orig<typeof import("@/lib/avaliacao-atendimento/anteriores")>()),
  previaDeAnteriores: vi.fn(),
}));
vi.mock("@/lib/avaliacao-atendimento/enfileirar", () => ({
  enfileirarAvaliacoes: vi.fn(async (_db: unknown, l: unknown[]) => ({ enfileirados: l.length, falhas: 0 })),
}));

const ctx = { params: Promise.resolve({ id: AGENT_ID }) };
const URL_ = `http://localhost/api/v1/ai/system-agents/${AGENT_ID}/avaliar-anteriores`;
const AGENTE = {
  id: AGENT_ID,
  organization_id: ORG_ID,
  kind: "atendimento",
  enabled: true,
  pipeline_ids: ["p"],
  evaluation_settings: {},
  daily_run_limit: 2,
};
const cand = (i: number) => ({ organization_id: ORG_ID, system_agent_id: AGENT_ID, conversation_id: `c${i}`, contact_id: `k${i}` });

function admin(linha: object | null = AGENTE) {
  const a = makeAdmin((op: Op) => (op.table === "system_agents" ? { data: linha } : {}));
  vi.mocked(createAdminClient).mockReturnValue(a.client as never);
  return a;
}
const post = (body: unknown) => new NextRequest(URL_, { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(previaDeAnteriores).mockResolvedValue({
    candidatas: [cand(1), cand(2), cand(3), cand(4), cand(5)],
    total: 5,
    cabem_hoje: 2,
    limite_diario: 2,
    ja_avaliadas: 7,
  });
});

describe("/api/v1/ai/system-agents/:id/avaliar-anteriores", () => {
  it("GET devolve a prévia sem a lista de candidatas, filtrando a org da sessão", async () => {
    mockPapel("manager");
    const a = admin();
    const { GET } = await import("./route");
    const res = await GET(new NextRequest(`${URL_}?dias=60`), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: unknown };
    expect(body.data).toEqual({ total: 5, cabem_hoje: 2, limite_diario: 2, ja_avaliadas: 7 });
    expect(vi.mocked(previaDeAnteriores).mock.calls[0]![2]).toBe(60);
    expect(a.ops[0]!.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
  });

  it("GET com dias fora de 7–90 → 422", async () => {
    mockPapel("manager");
    admin();
    const { GET } = await import("./route");
    for (const d of ["6", "91", "abc", ""]) {
      expect((await GET(new NextRequest(`${URL_}?dias=${d}`), ctx)).status).toBe(422);
    }
  });

  it("POST enfileira só até cabem_hoje, devolve restantes e audita", async () => {
    mockPapel("admin");
    admin();
    const { POST } = await import("./route");
    const res = await POST(post({ dias: 90 }), ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual({ enfileiradas: 2, restantes: 3 });
    expect(vi.mocked(enfileirarAvaliacoes).mock.calls[0]![1]).toEqual([cand(1), cand(2)]);
    expect(requireSupportWrite).toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "atendimento.avaliacao_retroativa", organizationId: ORG_ID, resourceId: AGENT_ID }),
    );
  });

  it("POST com a cota esgotada não enfileira nem audita", async () => {
    mockPapel("admin");
    admin();
    vi.mocked(previaDeAnteriores).mockResolvedValueOnce({ candidatas: [cand(9)], total: 1, cabem_hoje: 0, limite_diario: 2, ja_avaliadas: 0 });
    const { POST } = await import("./route");
    const res = await POST(post({ dias: 30 }), ctx);
    expect(((await res.json()) as { data: unknown }).data).toEqual({ enfileiradas: 0, restantes: 1 });
    expect(enfileirarAvaliacoes).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("POST exige admin", async () => {
    mockPapel("manager");
    admin();
    const { POST } = await import("./route");
    expect((await POST(post({ dias: 30 }), ctx)).status).toBe(403);
  });

  it("POST com dias inválido → 422; rate limit → 429", async () => {
    mockPapel("admin");
    admin();
    const { POST } = await import("./route");
    expect((await POST(post({ dias: 5 }), ctx)).status).toBe(422);
    expect((await POST(post({ dias: 30, extra: 1 }), ctx)).status).toBe(422);
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, count: 4, limit: 3, window_sec: 60 });
    const res = await POST(post({ dias: 30 }), ctx);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  it("agente inexistente → 404; padrão ou desligado → 409", async () => {
    mockPapel("admin");
    const { POST } = await import("./route");
    admin(null);
    expect((await POST(post({ dias: 30 }), ctx)).status).toBe(404);
    admin({ ...AGENTE, kind: "padrao" });
    expect((await POST(post({ dias: 30 }), ctx)).status).toBe(409);
    admin({ ...AGENTE, enabled: false });
    const r = await POST(post({ dias: 30 }), ctx);
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { details: unknown } }).error.details).toEqual({ motivo: "desligado" });
    expect(enfileirarAvaliacoes).not.toHaveBeenCalled();
  });
});
