import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ lead: null as { owner_user_id: string | null } | null, filtros: [] as unknown[][], nomes: new Map<string, string | null>() }));

vi.mock("@/lib/users/nome-do-atendente", () => ({
  nomesDosAtendentes: async (ids: string[]) => new Map(ids.map((id) => [id, h.nomes.get(id) ?? null])),
}));

import { vendedorDaProposta } from "./vendedor-da-proposta";

const admin = {
  from: () => {
    const q = {
      select: () => q,
      eq: (...a: unknown[]) => {
        h.filtros.push(a);
        return q;
      },
      maybeSingle: async () => ({ data: h.lead, error: null }),
    };
    return q;
  },
} as never;

beforeEach(() => {
  h.lead = null;
  h.filtros = [];
  h.nomes = new Map();
});

describe("vendedorDaProposta", () => {
  it("sem lead: sem vendedor e sem consulta", async () => {
    expect(await vendedorDaProposta(admin, "org", null)).toBeNull();
    expect(h.filtros).toHaveLength(0);
  });
  it("nome do responsável pelo lead, filtrando a organização", async () => {
    h.lead = { owner_user_id: "u1" };
    h.nomes.set("u1", "Junior Aleixo Passos");
    expect(await vendedorDaProposta(admin, "org", "lead1")).toBe("Junior Aleixo Passos");
    expect(h.filtros).toContainEqual(["organization_id", "org"]);
  });
  it("lead sem responsável humano: sem vendedor", async () => {
    h.lead = { owner_user_id: null };
    expect(await vendedorDaProposta(admin, "org", "lead1")).toBeNull();
  });
});
