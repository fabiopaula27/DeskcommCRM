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
const URL_ = `http://localhost/api/v1/ai/system-agents/${AGENT_ID}/verificar-anteriores`;
const AGORA = Date.now();
const h = (horas: number) => new Date(AGORA - horas * 3600_000).toISOString();
const AGENTE = { id: AGENT_ID, organization_id: ORG_ID, kind: "padrao", enabled: true, pipeline_ids: ["p"], daily_run_limit: 2 };

function banco(agente: Linha | null = AGENTE, convs = 5) {
  const ids = Array.from({ length: convs }, (_, i) => `c${i}`);
  const t: Record<string, Linha[]> = {
    system_agents: agente ? [agente] : [],
    conversations: ids.map((id, i) => ({ id, organization_id: ORG_ID, contact_id: `k-${id}`, is_group: false, last_message_at: h(24 * (1 + i)) })),
    crm_leads: ids.map((id) => ({ id: `l-${id}`, organization_id: ORG_ID, contact_id: `k-${id}`, pipeline_id: "p", status: "open" })),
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

describe("/api/v1/ai/system-agents/:id/verificar-anteriores", () => {
  it("GET devolve a prévia e tem rate limit de 20/min", async () => {
    mockPapel("manager");
    banco();
    const { GET } = await import("./route");
    const res = await GET(new NextRequest(`${URL_}?dias=30`), ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Corpo<unknown>).data).toEqual({ total: 5, total_limitado: false, cabem_hoje: 2, limite_diario: 2 });
    expect(vi.mocked(checkRateLimit).mock.calls[0]!.slice(1)).toEqual([20, 60]);
  });

  it("GET com dias fora de 7–90 → 422", async () => {
    mockPapel("manager");
    banco();
    const { GET } = await import("./route");
    for (const d of ["6", "91", "abc", ""]) expect((await GET(new NextRequest(`${URL_}?dias=${d}`), ctx)).status).toBe(422);
  });

  it("agente inexistente ou de outra org → 404", async () => {
    mockPapel("admin");
    banco({ ...AGENTE, organization_id: "outra" });
    const { GET, POST } = await import("./route");
    expect((await GET(new NextRequest(`${URL_}?dias=30`), ctx)).status).toBe(404);
    expect((await POST(post({ dias: 30, acoes: ["nota"] }), ctx)).status).toBe(404);
  });

  it("agente de atendimento → 409 agente_de_atendimento", async () => {
    mockPapel("admin");
    const t = banco({ ...AGENTE, kind: "atendimento" });
    const { GET, POST } = await import("./route");
    const r = await GET(new NextRequest(`${URL_}?dias=30`), ctx);
    expect(r.status).toBe(409);
    expect(JSON.stringify(await r.json())).toContain("agente_de_atendimento");
    expect((await POST(post({ dias: 30, acoes: ["nota"] }), ctx)).status).toBe(409);
    expect(t.job_queue).toHaveLength(0);
  });

  it("POST com acoes vazio, chave inválida ou dias fora → 422", async () => {
    mockPapel("admin");
    const t = banco();
    const { POST } = await import("./route");
    for (const b of [{ dias: 30, acoes: [] }, { dias: 30, acoes: ["enviar"] }, { dias: 30 }, { dias: 5, acoes: ["nota"] }]) {
      expect((await POST(post(b), ctx)).status).toBe(422);
    }
    expect(t.job_queue).toHaveLength(0);
  });

  it("POST enfileira só até cabem_hoje com modo/acoes, audita e chama requireSupportWrite", async () => {
    mockPapel("admin");
    const t = banco();
    const { POST } = await import("./route");
    const res = await POST(post({ dias: 30, acoes: ["produtos", "nota"] }), ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Corpo<unknown>).data).toEqual({ enfileiradas: 2, ja_na_fila: 0, ha_mais: true, cabem_hoje: 0 });
    expect(t.job_queue.map((j) => (j.payload as Linha).conversation_id)).toEqual(["c0", "c1"]);
    expect(t.job_queue.every((j) => (j.payload as Linha).modo === "retroativo")).toBe(true);
    expect((t.job_queue[0]!.payload as Linha).acoes).toEqual(["produtos", "nota"]);
    expect(requireSupportWrite).toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "system_agent.retroativo_enfileirado", organizationId: ORG_ID, resourceId: AGENT_ID }),
    );
  });

  it("dois POSTs SIMULTÂNEOS: um job por conversa, nunca acima do limite", async () => {
    mockPapel("admin");
    const t = banco();
    const { POST } = await import("./route");
    await Promise.all([POST(post({ dias: 30, acoes: ["nota"] }), ctx), POST(post({ dias: 30, acoes: ["nota"] }), ctx)]);
    const convs = t.job_queue.map((j) => (j.payload as Linha).conversation_id);
    expect(new Set(convs).size).toBe(convs.length);
    expect(convs.length).toBeLessThanOrEqual(2);
  });

  it("viewer/agent → 403 no POST; suporte negado barra antes de tudo", async () => {
    mockPapel("manager");
    banco();
    const { POST } = await import("./route");
    expect((await POST(post({ dias: 30, acoes: ["nota"] }), ctx)).status).toBe(403);
    vi.mocked(requireSupportWrite).mockResolvedValueOnce(new Response(null, { status: 403 }) as never);
    expect((await POST(post({ dias: 30, acoes: ["nota"] }), ctx)).status).toBe(403);
  });
});
