import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

import { AGENT_ID, ORG_ID, mockPapel } from "../../test-helpers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/fuso-da-org", () => ({ fusoDaOrganizacao: vi.fn(async () => "America/Sao_Paulo") }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, count: 1, limit: 3, window_sec: 60 })),
}));

type Linha = Record<string, unknown>;
const ctx = { params: Promise.resolve({ id: AGENT_ID }) };
const URL_ = `http://localhost/api/v1/ai/system-agents/${AGENT_ID}/avaliar-anteriores`;
const AGORA = Date.now();
const h = (horas: number) => new Date(AGORA - horas * 3600_000).toISOString();
const AGENTE = {
  id: AGENT_ID,
  organization_id: ORG_ID,
  kind: "atendimento",
  enabled: true,
  pipeline_ids: ["p"],
  evaluation_settings: {},
  daily_run_limit: 2,
};

/**
 * Banco de mentira COMPARTILHADO entre o admin (leituras) e o pool (inserts em
 * job_queue, com o índice único de source_event_id), para os pedidos se verem.
 */
function banco(agente: Linha | null = AGENTE, convs = 5) {
  const ids = Array.from({ length: convs }, (_, i) => `c${i}`);
  const t: Record<string, Linha[]> = {
    system_agents: agente ? [agente] : [],
    conversations: ids.map((id, i) => ({ id, organization_id: ORG_ID, contact_id: `k-${id}`, is_group: false, last_message_at: h(24 * (10 + i)) })),
    crm_leads: ids.map((id) => ({ id: `l-${id}`, organization_id: ORG_ID, contact_id: `k-${id}`, pipeline_id: "p", status: "open" })),
    service_evaluations: [],
    system_agent_runs: [],
    job_queue: [],
  };
  const admin = {
    from(tabela: string) {
      let linhas = [...(t[tabela] ?? [])];
      let head = false;
      const q: Record<string, unknown> = {
        select: (_c?: string, o?: { head?: boolean }) => ((head = o?.head === true), q),
        eq: (c: string, v: unknown) => {
          const [col, chave] = c.split("->>");
          linhas = linhas.filter((l) => (chave ? (l[col!] as Linha | null)?.[chave] === v : l[c] === v));
          return q;
        },
        in: (c: string, vs: unknown[]) => ((linhas = linhas.filter((l) => vs.includes(l[c]))), q),
        gt: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) > v)), q),
        gte: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) >= v)), q),
        lt: (c: string, v: string) => ((linhas = linhas.filter((l) => String(l[c]) < v)), q),
        neq: () => q,
        order: () => q,
        range: (de: number, ate: number) => ((linhas = linhas.slice(de, ate + 1)), q),
        limit: (n: number) => ((linhas = linhas.slice(0, n)), q),
        maybeSingle: () => Promise.resolve({ data: linhas[0] ?? null, error: null }),
        then: (res: (v: unknown) => unknown) =>
          res(head ? { data: null, count: linhas.length, error: null } : { data: linhas, error: null }),
      };
      return q;
    },
  };
  const pool = {
    async query(sql: string, p: unknown[]) {
      // Cede a vez: os dois pedidos concorrentes intercalam de verdade.
      await new Promise((r) => setTimeout(r, 0));
      if (sql.startsWith("insert into job_queue")) {
        const [org, contact, kind, src, payload] = p as [string, string, string, string | null, Linha];
        if (src && t.job_queue.some((j) => j.organization_id === org && j.source_event_id === src)) {
          throw Object.assign(new Error("dup"), { code: "23505" });
        }
        const job = { id: `j${t.job_queue.length}`, organization_id: org, contact_id: contact, kind, source_event_id: src, payload, status: "pending" };
        t.job_queue.push(job);
        return { rows: [job] };
      }
      if (sql.includes("from job_queue where organization_id")) {
        return { rows: t.job_queue.filter((j) => j.source_event_id === p[1]) };
      }
      throw new Error(`sql inesperado: ${sql}`);
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(admin as never);
  vi.mocked(getRequestPool).mockReturnValue(pool as never);
  return t;
}

const post = (body: unknown) => new NextRequest(URL_, { method: "POST", body: JSON.stringify(body) });
type Corpo<T> = { data: T };

beforeEach(() => vi.clearAllMocks());

describe("/api/v1/ai/system-agents/:id/avaliar-anteriores", () => {
  it("GET devolve a prévia (com total_limitado) e tem rate limit de 20/min", async () => {
    mockPapel("manager");
    banco();
    const { GET } = await import("./route");
    const res = await GET(new NextRequest(`${URL_}?dias=90`), ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Corpo<unknown>).data).toEqual({
      total: 5,
      total_limitado: false,
      cabem_hoje: 2,
      limite_diario: 2,
      ja_avaliadas: 0,
    });
    expect(vi.mocked(checkRateLimit).mock.calls[0]!.slice(1)).toEqual([20, 60]);
  });

  it("GET com dias fora de 7–90 → 422", async () => {
    mockPapel("manager");
    banco();
    const { GET } = await import("./route");
    for (const d of ["6", "91", "abc", ""]) {
      expect((await GET(new NextRequest(`${URL_}?dias=${d}`), ctx)).status).toBe(422);
    }
  });

  it("POST enfileira só até cabem_hoje, mais novas primeiro, e audita", async () => {
    mockPapel("admin");
    const t = banco();
    const { POST } = await import("./route");
    const res = await POST(post({ dias: 90 }), ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Corpo<unknown>).data).toEqual({ enfileiradas: 2, ja_na_fila: 0, ha_mais: true, cabem_hoje: 0 });
    expect(t.job_queue.map((j) => (j.payload as Linha).conversation_id)).toEqual(["c0", "c1"]);
    expect(t.job_queue.every((j) => typeof j.source_event_id === "string")).toBe(true);
    expect(requireSupportWrite).toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "atendimento.avaliacao_retroativa", organizationId: ORG_ID, resourceId: AGENT_ID }),
    );
  });

  it("dois POSTs SIMULTÂNEOS sobre o mesmo banco: um job por conversa, nunca acima do limite diário", async () => {
    mockPapel("admin");
    const t = banco();
    const { POST } = await import("./route");
    const [r1, r2] = await Promise.all([POST(post({ dias: 90 }), ctx), POST(post({ dias: 90 }), ctx)]);
    const d1 = ((await r1.json()) as Corpo<{ enfileiradas: number }>).data;
    const d2 = ((await r2.json()) as Corpo<{ enfileiradas: number }>).data;
    expect(t.job_queue).toHaveLength(2);
    expect(d1.enfileiradas + d2.enfileiradas).toBe(2);
    const convs = t.job_queue.map((j) => (j.payload as Linha).conversation_id);
    expect(new Set(convs).size).toBe(convs.length);
  });

  it("dois POSTs em sequência: o segundo não enfileira nada (cota consumida pela fila)", async () => {
    mockPapel("admin");
    const t = banco(AGENTE, 5);
    const { POST } = await import("./route");
    await POST(post({ dias: 90 }), ctx);
    const r2 = await POST(post({ dias: 90 }), ctx);
    expect(((await r2.json()) as Corpo<unknown>).data).toEqual({ enfileiradas: 0, ja_na_fila: 0, ha_mais: null, cabem_hoje: 0 });
    expect(t.job_queue).toHaveLength(2);
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("POST exige admin", async () => {
    mockPapel("manager");
    banco();
    const { POST } = await import("./route");
    expect((await POST(post({ dias: 30 }), ctx)).status).toBe(403);
  });

  it("POST com dias inválido → 422; rate limit → 429", async () => {
    mockPapel("admin");
    banco();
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
    banco(null);
    expect((await POST(post({ dias: 30 }), ctx)).status).toBe(404);
    banco({ ...AGENTE, kind: "padrao" });
    expect((await POST(post({ dias: 30 }), ctx)).status).toBe(409);
    const t = banco({ ...AGENTE, enabled: false });
    const r = await POST(post({ dias: 30 }), ctx);
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { details: unknown } }).error.details).toEqual({ motivo: "desligado" });
    expect(t.job_queue).toHaveLength(0);
  });
});
