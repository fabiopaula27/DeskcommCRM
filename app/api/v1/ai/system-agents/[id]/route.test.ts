import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

import { AGENT_ID, ORG_ID, makeAdmin, mockPapel, type Op } from "../test-helpers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ctx = { params: Promise.resolve({ id: AGENT_ID }) };
const URL_ = `http://localhost/api/v1/ai/system-agents/${AGENT_ID}`;

const LINHA = {
  id: AGENT_ID,
  name: "Organizador",
  enabled: false,
  instructions: "x",
  credential_id: null,
  model: null,
  pipeline_ids: [],
  permissions: {},
  read_media: true,
  daily_run_limit: 500,
};

function admin(existe = true) {
  return makeAdmin((op: Op) => {
    if (op.table !== "system_agents") return {};
    if (op.op === "update") return { data: { ...LINHA, ...(op.payload as object) } };
    if (op.op === "delete") return { data: existe ? { id: AGENT_ID } : null };
    return { data: existe ? LINHA : null };
  });
}

beforeEach(() => vi.clearAllMocks());

describe("/api/v1/ai/system-agents/:id", () => {
  it("PATCH aceita produtos_fonte (o form manda o objeto inteiro) e o preserva quando ausente", async () => {
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.table !== "system_agents") return {};
      if (op.op === "update") return { data: { ...LINHA, ...(op.payload as object) } };
      return { data: { ...LINHA, permissions: { produtos: true, produtos_fonte: "midia" } } };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const r1 = await PATCH(
      new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ permissions: { produtos: true, produtos_fonte: "ambos", nota: true } }) }),
      ctx,
    );
    expect(r1.status).toBe(200);
    const p1 = a.ops.filter((o) => o.op === "update").at(-1)?.payload as { permissions: Record<string, unknown> };
    expect(p1.permissions.produtos_fonte).toBe("ambos");
    const r2 = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ permissions: { nota: false } }) }), ctx);
    expect(r2.status).toBe(200);
    const p2 = a.ops.filter((o) => o.op === "update").at(-1)?.payload as { permissions: Record<string, unknown> };
    expect(p2.permissions.produtos_fonte).toBe("midia");
    expect(p2.permissions.produtos).toBe(true);
    const r3 = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ permissions: { produtos_fonte: "x" } }) }), ctx);
    expect(r3.status).toBe(422);
  });

  it("PATCH recusa produto padrão que não é desta organização ou está inativo (422)", async () => {
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.table === "catalog_products") return { data: null };
      if (op.table !== "system_agents") return {};
      if (op.op === "update") return { data: { ...LINHA, ...(op.payload as object) } };
      return { data: LINHA };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const r = await PATCH(
      new NextRequest(URL_, {
        method: "PATCH",
        body: JSON.stringify({ permissions: { produtos_padrao_id: "77777777-7777-4777-8777-777777777777" } }),
      }),
      ctx,
    );
    expect(r.status).toBe(422);
    const consulta = a.ops.find((o) => o.table === "catalog_products");
    expect(consulta?.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
    expect(consulta?.filters).toContainEqual(["eq", "ativo", true]);
    expect(a.ops.some((o) => o.op === "update")).toBe(false);
  });

  it("PATCH aceita produtos_padrao_id (uuid ou null), o preserva quando ausente e recusa lixo", async () => {
    const PADRAO = "11111111-1111-4111-8111-111111111111";
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.table !== "system_agents") return {};
      if (op.op === "update") return { data: { ...LINHA, ...(op.payload as object) } };
      return { data: { ...LINHA, permissions: { produtos: true, produtos_padrao_id: PADRAO } } };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const ultimo = () => (a.ops.filter((o) => o.op === "update").at(-1)?.payload as { permissions: Record<string, unknown> }).permissions;
    const r1 = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ permissions: { produtos_padrao_id: null } }) }), ctx);
    expect(r1.status).toBe(200);
    expect(ultimo().produtos_padrao_id).toBeNull();
    const r2 = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ permissions: { nota: false } }) }), ctx);
    expect(r2.status).toBe(200);
    expect(ultimo().produtos_padrao_id).toBe(PADRAO);
    const r3 = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ permissions: { produtos_padrao_id: "x" } }) }), ctx);
    expect(r3.status).toBe(422);
  });

  it("PATCH daily_run_limit=800 é persistido e auditado", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ daily_run_limit: 800 }) }), ctx);
    expect(res.status).toBe(200);
    const up = a.ops.find((o) => o.op === "update");
    expect(up?.payload).toEqual({ daily_run_limit: 800 });
    expect(up?.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
    const body = (await res.json()) as { data: { agent: { daily_run_limit: number } } };
    expect(body.data.agent.daily_run_limit).toBe(800);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "system_agent.updated" }));
  });

  it("PATCH grava media_settings", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const ms = { foto: { ativo: true, origem: "lead", instrucao: "Leia o comprovante", exemplo_path: null } };
    const res = await PATCH(
      new NextRequest(URL_, {
        method: "PATCH",
        body: JSON.stringify({ media_settings: ms }),
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    const up = a.ops.find((o) => o.op === "update");
    const payload = up?.payload as { media_settings: unknown };
    expect(payload.media_settings).toEqual(ms);
  });

  it("PATCH com origem inválida ou instrução > 2000 → 422", async () => {
    mockPapel("admin");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { PATCH } = await import("./route");
    for (const foto of [
      { ativo: true, origem: "todos" },
      { ativo: true, instrucao: "x".repeat(2001) },
    ]) {
      const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ media_settings: { foto } }) }), ctx);
      expect(res.status).toBe(422);
    }
  });

  it("PATCH nunca muda exemplo_path: ignora o do cliente e preserva o gravado; tipo ausente fica como está", async () => {
    mockPapel("admin");
    const foto = `${ORG_ID}/system-agents/${AGENT_ID}/foto-exemplo.png`;
    const doc = `${ORG_ID}/system-agents/${AGENT_ID}/documento-exemplo.pdf`;
    const gravado = {
      foto: { ativo: true, origem: "lead", instrucao: "a", exemplo_path: foto },
      documento: { ativo: true, origem: "ambos", instrucao: "b", exemplo_path: doc },
    };
    const a = makeAdmin((op: Op) => {
      if (op.table !== "system_agents") return {};
      if (op.op === "update") return { data: { ...LINHA, ...(op.payload as object) } };
      return { data: { ...LINHA, media_settings: gravado } };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    // só foto, sem exemplo_path; e um exemplo_path forjado de outra org
    const res = await PATCH(
      new NextRequest(URL_, {
        method: "PATCH",
        body: JSON.stringify({ media_settings: { foto: { ativo: false, origem: "equipe", instrucao: "novo", exemplo_path: "outra-org/x.png" } } }),
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    const up = a.ops.find((o) => o.op === "update")?.payload as { media_settings: typeof gravado };
    expect(up.media_settings.foto).toEqual({ ativo: false, origem: "equipe", instrucao: "novo", exemplo_path: foto });
    expect(up.media_settings.documento).toEqual(gravado.documento);

    const res2 = await PATCH(
      new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ media_settings: { foto: { ativo: true } } }) }),
      ctx,
    );
    expect(res2.status).toBe(200);
    const up2 = a.ops.filter((o) => o.op === "update")[1]?.payload as { media_settings: typeof gravado };
    expect(up2.media_settings.foto.exemplo_path).toBe(foto);
    expect(up2.media_settings.documento.exemplo_path).toBe(doc);
  });

  it("GET num banco sem a 9133 recua para as colunas antigas", async () => {
    mockPapel("manager");
    const tentativas: string[] = [];
    const a = makeAdmin(() => ({ data: LINHA }));
    const from = a.client.from.bind(a.client);
    a.client.from = ((t: string) => {
      const b = from(t) as Record<string, unknown>;
      const select = b.select as (c: string) => unknown;
      b.select = (c: string) => {
        tentativas.push(c);
        if (c.includes("media_settings")) {
          const e = { code: "42703", message: "column system_agents.media_settings does not exist" };
          const falha = { maybeSingle: async () => ({ data: null, error: e }), eq: () => falha };
          return falha;
        }
        return select(c);
      };
      return b;
    }) as never;
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./route");
    const res = await GET(new NextRequest(URL_), ctx);
    expect(res.status).toBe(200);
    expect(tentativas).toHaveLength(2);
    expect(tentativas[1]).not.toContain("media_settings");
  });

  it("GET com erro que não é coluna inexistente → 500 sem segunda tentativa", async () => {
    mockPapel("manager");
    let n = 0;
    const a = makeAdmin(() => ({ data: LINHA }));
    const from = a.client.from.bind(a.client);
    a.client.from = ((t: string) => {
      const b = from(t) as Record<string, unknown>;
      b.select = () => {
        n++;
        const falha = { maybeSingle: async () => ({ data: null, error: { code: "57014", message: "timeout media_settings" } }), eq: () => falha };
        return falha;
      };
      return b;
    }) as never;
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./route");
    expect((await GET(new NextRequest(URL_), ctx)).status).toBe(500);
    expect(n).toBe(1);
  });

  it("PATCH fora da faixa → 422", async () => {
    mockPapel("admin");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ daily_run_limit: 0 }) }), ctx);
    expect(res.status).toBe(422);
  });

  it("GET de outra org → 404", async () => {
    mockPapel("manager");
    vi.mocked(createAdminClient).mockReturnValue(admin(false).client as never);
    const { GET } = await import("./route");
    expect((await GET(new NextRequest(URL_), ctx)).status).toBe(404);
  });

  it("DELETE audita system_agent.deleted", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { DELETE } = await import("./route");
    const res = await DELETE(new NextRequest(URL_, { method: "DELETE" }), ctx);
    expect(res.status).toBe(200);
    expect(a.ops.find((o) => o.op === "delete")?.filters).toContainEqual(["eq", "organization_id", ORG_ID]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "system_agent.deleted" }));
  });

  it("DELETE por agent → 403", async () => {
    mockPapel("agent");
    vi.mocked(createAdminClient).mockReturnValue(admin().client as never);
    const { DELETE } = await import("./route");
    expect((await DELETE(new NextRequest(URL_, { method: "DELETE" }), ctx)).status).toBe(403);
  });
});

describe("banco sem a migration 9133", () => {
  it("PATCH media_settings → 409 'Atualize o banco: rode a migration 9133'", async () => {
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.table !== "system_agents") return {};
      return { error: { code: "42703", message: "column system_agents.media_settings does not exist" } };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const ms = { foto: { ativo: true, origem: "lead", instrucao: "", exemplo_path: null } };
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ media_settings: ms }) }), ctx);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("Atualize o banco: rode a migration 9133");
  });

  it("PATCH media_settings com update recusado (PGRST204) → 409", async () => {
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.table !== "system_agents") return {};
      if (op.op === "update") return { error: { code: "PGRST204", message: "Could not find the 'media_settings' column" } };
      return { data: LINHA };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ media_settings: { foto: { ativo: true, origem: "lead", instrucao: "", exemplo_path: null } } }) }), ctx);
    expect(res.status).toBe(409);
  });
});


describe("/api/v1/ai/system-agents/:id — agente de atendimento (9135)", () => {
  it("PATCH grava kind e evaluation_settings completos", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(
      new NextRequest(URL_, {
        method: "PATCH",
        body: JSON.stringify({ kind: "atendimento", evaluation_settings: { perfis: ["atendimento"], nota_minima_alerta: 70 } }),
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    const up = a.ops.find((o) => o.op === "update")?.payload as {
      kind: string;
      evaluation_settings: { perfis: string[]; nota_minima_alerta: number; avaliar_apos_horas: number };
    };
    expect(up.kind).toBe("atendimento");
    expect(up.evaluation_settings).toMatchObject({ perfis: ["atendimento"], nota_minima_alerta: 70, avaliar_apos_horas: 2 });
  });

  it("PATCH com pesos que não somam 100 → 400 sem update", async () => {
    mockPapel("admin");
    const a = admin();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(
      new NextRequest(URL_, {
        method: "PATCH",
        body: JSON.stringify({ evaluation_settings: { pesos: { atendimento: { comunicacao: 10 } } } }),
      }),
      ctx,
    );
    expect(res.status).toBe(400);
    expect(a.ops.some((o) => o.op === "update")).toBe(false);
  });

  it("PATCH kind num banco sem a 9135 → 409 'migration 9135'", async () => {
    mockPapel("admin");
    const a = makeAdmin((op: Op) => {
      if (op.op === "update") return { error: { code: "PGRST204", message: "Could not find the 'kind' column" } };
      return { data: LINHA };
    });
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ kind: "atendimento" }) }), ctx);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("9135");
  });

  it("GET num banco com a 9133 mas sem a 9135 recua só as colunas novas", async () => {
    mockPapel("manager");
    const tentativas: string[] = [];
    const a = makeAdmin(() => ({ data: LINHA }));
    const from = a.client.from.bind(a.client);
    a.client.from = ((t: string) => {
      const b = from(t) as Record<string, unknown>;
      const select = b.select as (c: string) => unknown;
      b.select = (c: string) => {
        tentativas.push(c);
        if (c.includes("evaluation_settings")) {
          const e = { code: "42703", message: "column system_agents.kind does not exist" };
          const falha = { maybeSingle: async () => ({ data: null, error: e }), eq: () => falha };
          return falha;
        }
        return select(c);
      };
      return b;
    }) as never;
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { GET } = await import("./route");
    const res = await GET(new NextRequest(URL_), ctx);
    expect(res.status).toBe(200);
    expect(tentativas).toHaveLength(2);
    expect(tentativas[1]).toContain("media_settings");
    expect(tentativas[1]).not.toContain("kind");
  });
});

describe("PATCH evaluation_settings mescla sobre o gravado", () => {
  const GRAVADO = {
    perfis: ["atendimento"],
    pesos: { atendimento: { comunicacao: 25, agilidade: 0 } },
    avaliar_apos_horas: 6,
    alerta_central: false,
    nota_minima_alerta: 50,
  };

  function adminComGravado() {
    return makeAdmin((op: Op) => {
      if (op.op === "update") return { data: { ...LINHA, ...(op.payload as object) } };
      return { data: { ...LINHA, evaluation_settings: GRAVADO } };
    });
  }

  it("só nota_minima_alerta mantém pesos, horas, alerta e perfis gravados", async () => {
    mockPapel("admin");
    const a = adminComGravado();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    const res = await PATCH(
      new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ evaluation_settings: { nota_minima_alerta: 70 } }) }),
      ctx,
    );
    expect(res.status).toBe(200);
    const up = a.ops.find((o) => o.op === "update")?.payload as {
      evaluation_settings: {
        perfis: string[];
        pesos: { atendimento: Record<string, number> };
        avaliar_apos_horas: number;
        alerta_central: boolean;
        nota_minima_alerta: number;
      };
    };
    const es = up.evaluation_settings;
    expect(es.nota_minima_alerta).toBe(70);
    expect(es.avaliar_apos_horas).toBe(6);
    expect(es.alerta_central).toBe(false);
    expect(es.perfis).toEqual(["atendimento"]);
    expect(es.pesos.atendimento).toMatchObject({ comunicacao: 25, agilidade: 0 });
  });

  it("pesos parciais fundem por critério e a soma 100 vale para o fundido", async () => {
    mockPapel("admin");
    const a = adminComGravado();
    vi.mocked(createAdminClient).mockReturnValue(a.client as never);
    const { PATCH } = await import("./route");
    // gravado soma 100 (25 no lugar de 15, 0 no lugar de 10); mudar só um critério quebra a soma → 400
    const ruim = await PATCH(
      new NextRequest(URL_, { method: "PATCH", body: JSON.stringify({ evaluation_settings: { pesos: { atendimento: { empatia: 20 } } } }) }),
      ctx,
    );
    expect(ruim.status).toBe(400);
    const bom = await PATCH(
      new NextRequest(URL_, {
        method: "PATCH",
        body: JSON.stringify({ evaluation_settings: { pesos: { atendimento: { empatia: 10, proatividade: 15 } } } }),
      }),
      ctx,
    );
    expect(bom.status).toBe(200);
  });
});
