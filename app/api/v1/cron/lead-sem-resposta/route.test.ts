import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_SECRET: "segredo", INTERNAL_CRON_SECRET: "", NEXT_PUBLIC_APP_URL: "https://crm.exemplo" },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/escalacao/lead-sem-resposta.handler", () => ({
  orgsComLeadSemResposta: vi.fn(),
  processarLeadSemResposta: vi.fn(),
}));

import { audit } from "@/lib/audit";
import { orgsComLeadSemResposta, processarLeadSemResposta } from "@/lib/escalacao/lead-sem-resposta.handler";
import { GET } from "./route";

const req = (auth?: string) =>
  new NextRequest("http://x/api/v1/cron/lead-sem-resposta", auth ? { headers: { authorization: auth } } : {});

beforeEach(() => {
  vi.mocked(audit).mockClear();
  vi.mocked(processarLeadSemResposta).mockReset();
  vi.mocked(orgsComLeadSemResposta).mockReset();
});

describe("cron lead-sem-resposta", () => {
  it("exige o segredo de cron como os irmãos", async () => {
    const r = await GET(req());
    expect(r.status).toBe(403);
    expect(orgsComLeadSemResposta).not.toHaveBeenCalled();
  });

  it("só processa as orgs com o bloco ligado e não audita rodada vazia", async () => {
    vi.mocked(orgsComLeadSemResposta).mockResolvedValue(["org-a"]);
    vi.mocked(processarLeadSemResposta).mockResolvedValue({ alertas: 0, respostas: 0, adiados: 2 });
    const r = await GET(req("Bearer segredo"));
    expect(r.status).toBe(200);
    expect(processarLeadSemResposta).toHaveBeenCalledTimes(1);
    expect(vi.mocked(processarLeadSemResposta).mock.calls[0]![1].orgId).toBe("org-a");
    expect(audit).not.toHaveBeenCalled();
  });

  it("audita routing.lead_sem_resposta com as contagens quando houve efeito", async () => {
    vi.mocked(orgsComLeadSemResposta).mockResolvedValue(["org-a", "org-b"]);
    vi.mocked(processarLeadSemResposta)
      .mockResolvedValueOnce({ alertas: 1, respostas: 0, adiados: 0 })
      .mockResolvedValueOnce({ alertas: 0, respostas: 1, adiados: 1 });
    await GET(req("Bearer segredo"));
    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]![0]).toMatchObject({
      action: "routing.lead_sem_resposta",
      metadata: { organizacoes: 2, alertas: 1, respostas: 1, adiados: 1 },
    });
  });

  it("uma org que falha não derruba as outras", async () => {
    vi.mocked(orgsComLeadSemResposta).mockResolvedValue(["org-a", "org-b"]);
    vi.mocked(processarLeadSemResposta)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ alertas: 1, respostas: 0, adiados: 0 });
    const r = await GET(req("Bearer segredo"));
    expect(r.status).toBe(200);
    expect(processarLeadSemResposta).toHaveBeenCalledTimes(2);
  });
});
