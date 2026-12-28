import { beforeEach, describe, expect, it, vi } from "vitest";

import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/erros-de-orcamento";
import { logger } from "@/lib/logger";

import {
  conferirSaldoDeTokens,
  esquecerCacheDeTokens,
  TokensEsgotadosError,
  TTL_DO_SALDO_MS,
} from "./gate-de-tokens";

const ORG = "11111111-1111-4111-8111-111111111111";

function poolCom(resposta: unknown | (() => never)) {
  const query = vi.fn(async (_sql: string, _params?: unknown[]) => {
    if (typeof resposta === "function") (resposta as () => never)();
    return { rows: [{ s: resposta }] };
  });
  return { pool: { query } as never, query };
}

const saldo = (restante: number | string | null) => ({
  cota_plano: restante === null ? null : 1_000_000,
  usado_no_ciclo: "1000000",
  extras_disponiveis: 0,
  restante,
  inicio_do_ciclo: "2026-12-01T00:00:00Z",
  fim_do_ciclo: "2027-01-01T00:00:00Z",
});

beforeEach(() => esquecerCacheDeTokens());

describe("TokensEsgotadosError", () => {
  it("tem code tokens_esgotados e é uma recusa de orçamento (os chamadores já a tratam)", () => {
    const e = new TokensEsgotadosError();
    expect(e.code).toBe("tokens_esgotados");
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(LlmBudgetExceededError);
    expect(e.terminal).toBe(true);
  });
});

describe("conferirSaldoDeTokens", () => {
  it("restante 0 → esgotado, e consulta fn_saldo_de_tokens com a org", async () => {
    const { pool, query } = poolCom(saldo(0));
    expect(await conferirSaldoDeTokens(pool, ORG, 0)).toBe("esgotado");
    expect(query.mock.calls[0]![0]).toMatch(/fn_saldo_de_tokens\(\$1\)/);
    expect(query.mock.calls[0]![1]).toEqual([ORG]);
  });

  it("restante como string \"0\" (bigint do node-pg) → esgotado", async () => {
    const { pool } = poolCom(saldo("0"));
    expect(await conferirSaldoDeTokens(pool, ORG, 0)).toBe("esgotado");
  });

  it("restante null (sem plano/ilimitado) → liberado", async () => {
    const { pool } = poolCom(saldo(null));
    expect(await conferirSaldoDeTokens(pool, ORG, 0)).toBe("liberado");
  });

  it("restante positivo → liberado", async () => {
    const { pool } = poolCom(saldo(5));
    expect(await conferirSaldoDeTokens(pool, ORG, 0)).toBe("liberado");
  });

  it("falha de leitura → liberado (falha ABERTA) e loga a causa", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const { pool } = poolCom(() => {
      throw new Error("connection refused");
    });
    expect(await conferirSaldoDeTokens(pool, ORG, 0)).toBe("liberado");
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls[0])).toMatch(/connection refused/);
    warn.mockRestore();
  });

  it("falha de leitura não fica em cache — a próxima chamada tenta de novo", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    let n = 0;
    const query = vi.fn(async () => {
      n++;
      if (n === 1) throw new Error("fora");
      return { rows: [{ s: saldo(0) }] };
    });
    const pool = { query } as never;
    expect(await conferirSaldoDeTokens(pool, ORG, 0)).toBe("liberado");
    expect(await conferirSaldoDeTokens(pool, ORG, 1)).toBe("esgotado");
    warn.mockRestore();
  });

  it("segunda chamada em menos de 30 s não consulta o banco; depois de 30 s consulta", async () => {
    const { pool, query } = poolCom(saldo(0));
    await conferirSaldoDeTokens(pool, ORG, 1_000);
    await conferirSaldoDeTokens(pool, ORG, 1_000 + TTL_DO_SALDO_MS - 1);
    expect(query).toHaveBeenCalledTimes(1);
    await conferirSaldoDeTokens(pool, ORG, 1_000 + TTL_DO_SALDO_MS);
    expect(query).toHaveBeenCalledTimes(2);
    expect(TTL_DO_SALDO_MS).toBe(30_000);
  });
});
