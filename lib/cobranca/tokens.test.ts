import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { lerSaldoDeTokens, lerSaldoDeTokensSoLeitura, milhoesParaTokens, tokensParaMilhoes } from "./tokens";

describe("milhoesParaTokens", () => {
  it("converte milhões, com vírgula ou ponto", () => {
    expect(milhoesParaTokens("3")).toBe(3_000_000);
    expect(milhoesParaTokens("2,5")).toBe(2_500_000);
    expect(milhoesParaTokens(" 0.5 ")).toBe(500_000);
    expect(milhoesParaTokens("1,2345678")).toBe(1_234_568);
  });
  it("vazio ou inválido = null", () => {
    expect(milhoesParaTokens("")).toBeNull();
    expect(milhoesParaTokens("   ")).toBeNull();
    expect(milhoesParaTokens("abc")).toBeNull();
    expect(milhoesParaTokens("0")).toBeNull();
    expect(milhoesParaTokens("-1")).toBeNull();
    expect(milhoesParaTokens("1,2,3")).toBeNull();
  });
});

describe("tokensParaMilhoes", () => {
  it("mi e mil em pt-BR", () => {
    expect(tokensParaMilhoes(3_000_000)).toBe("3 mi");
    expect(tokensParaMilhoes(1_200_000)).toBe("1,2 mi");
    expect(tokensParaMilhoes(500_000)).toBe("500 mil");
    expect(tokensParaMilhoes(0)).toBe("0");
    expect(tokensParaMilhoes(999)).toBe("999");
  });
});

function adminCom(resposta: { data: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(resposta);
  return { admin: { rpc } as unknown as SupabaseClient, rpc };
}

describe("lerSaldoDeTokens", () => {
  it("chama o RPC com a org e mapeia o jsonb", async () => {
    const { admin, rpc } = adminCom({
      data: {
        cota_plano: 3_000_000,
        usado_no_ciclo: 1_200_000,
        extras_disponiveis: 500_000,
        restante: 2_300_000,
        inicio_do_ciclo: "2026-12-12T00:00:00+00:00",
        fim_do_ciclo: "2027-01-12T00:00:00+00:00",
      },
      error: null,
    });
    const saldo = await lerSaldoDeTokens(admin, "org-1");
    expect(rpc).toHaveBeenCalledWith("fn_saldo_de_tokens", { p_org: "org-1" });
    expect(saldo).toEqual({
      cota_plano: 3_000_000,
      usado_no_ciclo: 1_200_000,
      extras_disponiveis: 500_000,
      restante: 2_300_000,
      inicio_do_ciclo: "2026-12-12T00:00:00+00:00",
      fim_do_ciclo: "2027-01-12T00:00:00+00:00",
    });
  });

  it("restante null = ilimitado", async () => {
    const { admin } = adminCom({
      data: { cota_plano: null, usado_no_ciclo: 10, extras_disponiveis: 0, restante: null, inicio_do_ciclo: null, fim_do_ciclo: null },
      error: null,
    });
    const saldo = await lerSaldoDeTokens(admin, "org-1");
    expect(saldo.restante).toBeNull();
    expect(saldo.cota_plano).toBeNull();
  });

  it("bigint como string vira número", async () => {
    const { admin } = adminCom({
      data: { cota_plano: "3000000", usado_no_ciclo: "5", extras_disponiveis: "0", restante: "2999995", inicio_do_ciclo: null, fim_do_ciclo: null },
      error: null,
    });
    expect((await lerSaldoDeTokens(admin, "o")).restante).toBe(2_999_995);
  });

  it("erro do RPC lança", async () => {
    const { admin } = adminCom({ data: null, error: { message: "boom" } });
    await expect(lerSaldoDeTokens(admin, "o")).rejects.toThrow(/boom/);
  });
});

describe("lerSaldoDeTokensSoLeitura", () => {
  it("chama a função SEM escrita e mapeia o mesmo formato", async () => {
    const { admin, rpc } = adminCom({
      data: { cota_plano: "1000", usado_no_ciclo: "10", extras_disponiveis: 0, restante: "990", inicio_do_ciclo: null, fim_do_ciclo: null },
      error: null,
    });
    const saldo = await lerSaldoDeTokensSoLeitura(admin, "org-1");
    expect(rpc).toHaveBeenCalledWith("fn_saldo_de_tokens_leitura", { p_org: "org-1" });
    expect(saldo.restante).toBe(990);
  });

  it("erro do RPC lança", async () => {
    const { admin } = adminCom({ data: null, error: { message: "boom" } });
    await expect(lerSaldoDeTokensSoLeitura(admin, "o")).rejects.toThrow(/fn_saldo_de_tokens_leitura: boom/);
  });
});
