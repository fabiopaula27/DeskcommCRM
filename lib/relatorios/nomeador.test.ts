import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ isServiceRoleConfigured: () => true }));

import { coletarDadosDoPdf } from "./coletar";
import { nomeadorPeloAuth } from "./envio-real";

const U = "11111111-1111-4111-8111-111111111111";

describe("nomes de atendentes no PDF", () => {
  it("atendente vazio ou inválido não derruba a busca; erro de um nome não derruba os outros", async () => {
    const getUserById = vi.fn(async (id: string) => {
      if (id === "22222222-2222-4222-8222-222222222222") throw new Error("rede");
      return { data: { user: { user_metadata: { full_name: "Ana" } } } };
    });
    const nomear = nomeadorPeloAuth({ auth: { admin: { getUserById } } } as never);
    const m = await nomear([U, null as unknown as string, "", "nao-e-uuid", "22222222-2222-4222-8222-222222222222"]);
    expect(m.get(U)).toBe("Ana");
    expect(getUserById).toHaveBeenCalledTimes(2);
  });

  it("conversa sem atendente aparece como 'Sem atendente'", async () => {
    const rpc = vi.fn(async (nome: string) =>
      nome === "fn_relatorio_atendimento"
        ? { data: { conversas_resumo: { total: 2 }, mensagens: {}, conversas_por_dia: [], por_canal: [], atendentes: [{ user_id: null, conversas: 2, mensagens: 3, vendas: 0 }] }, error: null }
        : { data: null, error: { code: "x" } },
    );
    const d = await coletarDadosDoPdf(
      { rpc } as never,
      { orgId: U, tz: "America/Sao_Paulo", from: new Date("2026-12-01T03:00:00Z"), to: new Date("2026-12-02T03:00:00Z"), de: "2026-12-01", ate: "2026-12-01" },
      async () => new Map(),
      async () => null,
    );
    expect(d.atendimento?.atendentes[0]?.nome).toBe("Sem atendente");
  });
});

describe("chamadas ao banco no PDF", () => {
  it("rpc que devolve thenable sem .catch (como o PostgREST) não derruba a coleta", async () => {
    const thenable = (v: unknown) => ({ then: (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(v).then(ok, ko) });
    const rpc = vi.fn((nome: string) =>
      thenable(nome === "fn_relatorio_leads" ? { data: { leads_total: 7, vendedores: [] }, error: null } : { data: null, error: { code: "x" } }),
    );
    const d = await coletarDadosDoPdf(
      { rpc } as never,
      { orgId: U, tz: "America/Sao_Paulo", from: new Date("2026-12-01T03:00:00Z"), to: new Date("2026-12-02T03:00:00Z"), de: "2026-12-01", ate: "2026-12-01" },
      async () => new Map(),
      async () => null,
    );
    expect(d.leads?.leads).toBe(7);
  });
});
