import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_SECRET: "segredo", INTERNAL_CRON_SECRET: "", NEXT_PUBLIC_APP_URL: "https://crm.exemplo" },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn(() => ({})) }));
vi.mock("@/lib/agent-engine/queue/queue", () => ({ enqueueJob: vi.fn(async () => ({ job: {}, deduped: false })) }));
vi.mock("@/lib/avaliacao-atendimento/candidatas", () => ({ selecionarCandidatas: vi.fn() }));

import { audit } from "@/lib/audit";
import { enqueueJob } from "@/lib/agent-engine/queue/queue";
import { selecionarCandidatas } from "@/lib/avaliacao-atendimento/candidatas";
import { GET } from "./route";

const req = (auth?: string) =>
  new NextRequest("http://x/api/v1/cron/avaliar-atendimento", auth ? { headers: { authorization: auth } } : {});
const cand = (n: number) => ({ organization_id: "o1", system_agent_id: "ag1", conversation_id: `cv${n}`, contact_id: `ct${n}` });

beforeEach(() => {
  vi.mocked(audit).mockClear();
  vi.mocked(enqueueJob).mockClear();
  vi.mocked(selecionarCandidatas).mockReset();
});

describe("cron avaliar-atendimento", () => {
  it("exige o segredo de cron", async () => {
    expect((await GET(req())).status).toBe(403);
    expect(selecionarCandidatas).not.toHaveBeenCalled();
  });

  it("sem candidatas: 200 {enfileirados:0}, sem job e sem audit", async () => {
    vi.mocked(selecionarCandidatas).mockResolvedValue([]);
    const r = await GET(req("Bearer segredo"));
    expect(r.status).toBe(200);
    expect((await r.json()).data.enfileirados).toBe(0);
    expect(enqueueJob).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("2 candidatas: 2 jobs system_agent_turn de avaliação e 1 audit", async () => {
    vi.mocked(selecionarCandidatas).mockResolvedValue([cand(1), cand(2)]);
    const r = await GET(req("Bearer segredo"));
    expect((await r.json()).data.enfileirados).toBe(2);
    expect(enqueueJob).toHaveBeenCalledTimes(2);
    expect(vi.mocked(enqueueJob).mock.calls[0]![1]).toBe("o1");
    expect(vi.mocked(enqueueJob).mock.calls[0]![2]).toMatchObject({
      kind: "system_agent_turn",
      leadId: "ct1",
      payload: { system_agent_id: "ag1", conversation_id: "cv1", message_id: "avaliacao", modo: "avaliacao" },
    });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]![0]).toMatchObject({ action: "atendimento.avaliacao_enfileirada", metadata: { enfileirados: 2 } });
  });

  it("falha ao enfileirar uma não derruba as outras", async () => {
    vi.mocked(selecionarCandidatas).mockResolvedValue([cand(1), cand(2)]);
    vi.mocked(enqueueJob).mockRejectedValueOnce(new Error("boom"));
    const r = await GET(req("Bearer segredo"));
    const d = (await r.json()).data;
    expect(d).toMatchObject({ enfileirados: 1, falhas: 1 });
    expect(audit).toHaveBeenCalledTimes(1);
  });
});
