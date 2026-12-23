import { describe, expect, it, vi } from "vitest";

import { consultarBloco, filtrosSchema, periodoAnterior } from "./consulta";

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
