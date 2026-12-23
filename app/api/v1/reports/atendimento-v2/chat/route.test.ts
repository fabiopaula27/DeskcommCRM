import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { streamText } from "ai";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolverModeloDoPonto: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const b = { select: () => b, eq: () => b, maybeSingle: async () => ({ data: { timezone: "UTC" } }) };
    return { from: () => b };
  },
}));
vi.mock("ai", async (orig) => ({
  ...(await orig<typeof import("ai")>()),
  streamText: vi.fn(() => ({ toTextStreamResponse: () => new Response("oi") })),
}));

import { POST } from "./route";

const ORG = "22222222-2222-4222-8222-222222222222";
const filtros = { from: "2026-11-08T00:00:00.000Z", to: "2026-11-15T00:00:00.000Z" };
const req = (body: unknown) =>
  new NextRequest("http://localhost/api/v1/reports/atendimento-v2/chat", { method: "POST", body: JSON.stringify(body) });
const corpo = { mensagens: [{ role: "user", content: "Como foi a semana?" }], filtros };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: "u1" }, org: { orgId: ORG, name: "O", role: "manager" } } as never);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, count: 1, limit: 20, window_sec: 60 });
  vi.mocked(resolverModeloDoPonto).mockResolvedValue({ model: {}, modelId: "m" } as never);
});

describe("POST atendimento-v2/chat", () => {
  it("viewer → 403", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: fail("forbidden_role", "x", 403) } as never);
    expect((await POST(req(corpo))).status).toBe(403);
    expect(streamText).not.toHaveBeenCalled();
  });
  it("mensagem > 2000 → 400", async () => {
    const res = await POST(req({ ...corpo, mensagens: [{ role: "user", content: "a".repeat(2001) }] }));
    expect(res.status).toBe(400);
  });
  it("mais de 20 mensagens → 400", async () => {
    const res = await POST(req({ ...corpo, mensagens: Array(21).fill({ role: "user", content: "a" }) }));
    expect(res.status).toBe(400);
  });
  it("sem credencial → 409 ia_sem_credencial", async () => {
    vi.mocked(resolverModeloDoPonto).mockResolvedValue(null as never);
    const res = await POST(req(corpo));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("ia_sem_credencial");
  });
  it("rate limit → 429 com Retry-After", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: false, count: 21, limit: 20, window_sec: 60 });
    const res = await POST(req(corpo));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect(vi.mocked(checkRateLimit).mock.calls[0]?.[0]).toBe("relatorio-chat:user:u1");
  });
  it("ok → stream com stopWhen e as 6 ferramentas", async () => {
    const res = await POST(req(corpo));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("oi");
    const arg = vi.mocked(streamText).mock.calls[0]?.[0] as unknown as { tools: Record<string, unknown>; stopWhen: unknown };
    expect(Object.keys(arg.tools).sort()).toEqual(
      ["avaliacoes_do_atendimento", "comparar_atendentes", "comparar_canais", "detalhe_atendente", "periodo_anterior", "visao_geral"],
    );
    expect(arg.stopWhen).toBeTruthy();
  });
});
