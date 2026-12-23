import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/users/nome-do-atendente", () => ({
  nomesDosAtendentes: vi.fn(async (ids: string[]) => new Map(ids.map((i) => [i, `Nome ${i}`]))),
}));

import { agenteDeAtendimentoAtivo, comNomesDosAtendentes, consultarBloco, filtrosSchema, periodoAnterior } from "./consulta";

const ORG = "22222222-2222-4222-8222-222222222222";
const BASE = { from: "2026-11-08T00:00:00.000Z", to: "2026-11-15T00:00:00.000Z" };

describe("filtrosSchema", () => {
  it("aceita período válido e filtros opcionais", () => {
    expect(filtrosSchema.safeParse({ ...BASE, canal: "instagram" }).success).toBe(true);
  });
  it("recusa to <= from", () => {
    expect(filtrosSchema.safeParse({ from: BASE.to, to: BASE.from }).success).toBe(false);
    expect(filtrosSchema.safeParse({ from: BASE.from, to: BASE.from }).success).toBe(false);
  });
  it("recusa período acima de 366 dias", () => {
    expect(filtrosSchema.safeParse({ from: "2025-01-01T00:00:00Z", to: "2026-02-01T00:00:00Z" }).success).toBe(false);
  });
  it("recusa canal desconhecido e uuid inválido", () => {
    expect(filtrosSchema.safeParse({ ...BASE, canal: "sms" }).success).toBe(false);
    expect(filtrosSchema.safeParse({ ...BASE, user_id: "x" }).success).toBe(false);
  });
});

describe("periodoAnterior", () => {
  it("é a mesma duração imediatamente antes de from, mantendo os filtros", () => {
    const p = periodoAnterior({ ...BASE, canal: "whatsapp" });
    expect(p).toEqual({ from: "2026-11-01T00:00:00.000Z", to: "2026-11-08T00:00:00.000Z", canal: "whatsapp" });
  });
});

describe("consultarBloco", () => {
  it("chama a função do bloco com os parâmetros certos", async () => {
    const rpc = vi.fn(async () => ({ data: { x: 1 }, error: null }));
    const r = await consultarBloco({ rpc } as never, ORG, "canais", { ...BASE, canal: "facebook" }, "America/Sao_Paulo");
    expect(r).toEqual({ ok: true, data: { x: 1 } });
    expect(rpc).toHaveBeenCalledWith("fn_rel_atend_canais", {
      p_org: ORG, p_from: BASE.from, p_to: BASE.to, p_tz: "America/Sao_Paulo",
      p_canal: "facebook", p_user: null, p_setor: null,
    });
  });
  it.each(["42883", "PGRST202"])("função ausente (%s) vira indisponivel", async (code) => {
    const rpc = vi.fn(async () => ({ data: null, error: { code } }));
    expect(await consultarBloco({ rpc } as never, ORG, "atendentes", BASE, "UTC")).toEqual({ ok: false, motivo: "indisponivel" });
  });
  it("outro erro vira erro", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "42501" } }));
    expect(await consultarBloco({ rpc } as never, ORG, "visao_geral", BASE, "UTC")).toEqual({ ok: false, motivo: "erro" });
  });
});

describe("comNomesDosAtendentes", () => {
  it("linha do celular: nome nulo, origem preservada, sem consultar id nulo", async () => {
    const { nomesDosAtendentes } = await import("@/lib/users/nome-do-atendente");
    vi.mocked(nomesDosAtendentes).mockClear();
    const r = await comNomesDosAtendentes([
      { user_id: "u1", origem: "equipe" },
      { user_id: null, origem: "celular" },
    ]);
    expect(r).toEqual([
      { user_id: "u1", origem: "equipe", nome: "Nome u1" },
      { user_id: null, origem: "celular", nome: null },
    ]);
    expect(vi.mocked(nomesDosAtendentes)).toHaveBeenCalledWith(["u1"]);
  });
  it("só a linha do celular: não consulta ninguém", async () => {
    const { nomesDosAtendentes } = await import("@/lib/users/nome-do-atendente");
    vi.mocked(nomesDosAtendentes).mockClear();
    await comNomesDosAtendentes([{ user_id: null }]);
    expect(vi.mocked(nomesDosAtendentes)).not.toHaveBeenCalled();
  });
});

describe("agenteDeAtendimentoAtivo", () => {
  const admin = (res: unknown, eqs: Array<[string, unknown]> = []) => {
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: () => q,
      eq: (k: string, v: unknown) => { eqs.push([k, v]); return q; },
      limit: () => q,
      then: (r: (v: unknown) => unknown) => r(res),
    });
    return { from: () => q } as never;
  };
  it("true quando há agente ligado, filtrando org, kind e enabled", async () => {
    const eqs: Array<[string, unknown]> = [];
    expect(await agenteDeAtendimentoAtivo(admin({ data: [{ id: "a" }], error: null }, eqs), ORG)).toBe(true);
    expect(eqs).toEqual([["organization_id", ORG], ["kind", "atendimento"], ["enabled", true]]);
  });
  it("false sem agente", async () => {
    expect(await agenteDeAtendimentoAtivo(admin({ data: [], error: null }), ORG)).toBe(false);
  });
  it("false se a coluna kind não existe (42703)", async () => {
    expect(await agenteDeAtendimentoAtivo(admin({ data: null, error: { code: "42703" } }), ORG)).toBe(false);
  });
});
