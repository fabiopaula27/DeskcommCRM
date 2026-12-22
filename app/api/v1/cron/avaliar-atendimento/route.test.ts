import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_SECRET: "segredo", INTERNAL_CRON_SECRET: "", NEXT_PUBLIC_APP_URL: "https://crm.exemplo" },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/agent-engine/agent/request-deps", () => ({ requestTurnDeps: () => ({}) }));
vi.mock("@/lib/agent-engine/agent/system-agent-turn", () => ({ criarPortasDoTurno: () => ({}) }));
vi.mock("@/lib/agente-do-sistema/avaliacao", () => ({ processarAvaliacoes: vi.fn() }));

import { audit } from "@/lib/audit";
import { processarAvaliacoes } from "@/lib/agente-do-sistema/avaliacao";
import { GET } from "./route";

const req = (auth?: string) =>
  new NextRequest("http://x/api/v1/cron/avaliar-atendimento", auth ? { headers: { authorization: auth } } : {});
const rodada = (o: object) => ({ sem_schema: false, agentes: 1, avaliadas: 0, invalidas: 0, falhas: 0, limitados: 0, ...o });

beforeEach(() => {
  vi.mocked(audit).mockClear();
  vi.mocked(processarAvaliacoes).mockReset();
});

describe("cron avaliar-atendimento", () => {
  it("exige o segredo de cron", async () => {
    expect((await GET(req())).status).toBe(403);
    expect(processarAvaliacoes).not.toHaveBeenCalled();
  });

  it("rodada sem avaliação (inclusive banco sem a 9133) responde 200 e não audita", async () => {
    vi.mocked(processarAvaliacoes).mockResolvedValue(rodada({ sem_schema: true, agentes: 0 }));
    expect((await GET(req("Bearer segredo"))).status).toBe(200);
    expect(audit).not.toHaveBeenCalled();
  });

  it("rodada com avaliação audita uma vez", async () => {
    vi.mocked(processarAvaliacoes).mockResolvedValue(rodada({ avaliadas: 2 }));
    expect((await GET(req("Bearer segredo"))).status).toBe(200);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]![0]).toMatchObject({ action: "system_agent.service_evaluation" });
  });
});
