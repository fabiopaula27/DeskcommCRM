import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: () => false }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

import { GET, PUT } from "./route";

const upsert = vi.fn(async () => ({ error: null }));
const select = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: "22222222-2222-4222-8222-222222222222", name: "Org", role: "admin" },
  } as never);
  const linha = { data: { ativo: true, abas: ["ia"] }, error: null };
  const builder: Record<string, unknown> = {};
  Object.assign(builder, {
    select: (cols: string) => { select(cols); return builder; },
    eq: () => builder,
    in: async () => ({ data: [], error: null }),
    maybeSingle: async () => linha,
    upsert,
  });
  vi.mocked(createAdminClient).mockReturnValue({ from: () => builder } as never);
});

const base = { ativo: true, frequencia: "diario", horario: "08:00", emails: ["a@x.com"], telefones: [], channel_session_id: null };
const put = (corpo: unknown) =>
  PUT(new NextRequest("http://x/api/v1/reports/schedule", { method: "PUT", body: JSON.stringify(corpo) }));

describe("/api/v1/reports/schedule", () => {
  it("PUT com abas vazias dá 422", async () => {
    const res = await put({ ...base, abas: [] });
    expect(res.status).toBe(422);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("PUT grava as abas e audita", async () => {
    const res = await put({ ...base, abas: ["ia"] });
    expect(res.status).toBe(200);
    expect((upsert.mock.calls[0] as unknown[])[0]).toMatchObject({ abas: ["ia"] });
    expect(vi.mocked(audit).mock.calls[0]![0].metadata).toMatchObject({ abas: ["ia"] });
  });

  it("PUT sem abas grava null (todas)", async () => {
    await put(base);
    expect((upsert.mock.calls[0] as unknown[])[0]).toMatchObject({ abas: null });
  });

  it("GET inclui abas", async () => {
    const res = await GET();
    expect(select.mock.calls.some(([c]) => String(c).includes("abas"))).toBe(true);
    expect((await res.json()).data.agendamento.abas).toEqual(["ia"]);
  });
});
