import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { resumoDoAgente } from "./resumo";

/**
 * Fake do PostgREST com max_rows=1000: leitura de linhas nunca devolve mais de
 * 1000 por chamada; `count: exact, head` devolve o total verdadeiro.
 */
function fakeAdmin(total: number, agiu: number, hoje: number) {
  const linhas = Array.from({ length: total }, () => ({ cost_usd_micros: 10 }));
  return {
    from() {
      const op: { head?: boolean; agiu?: boolean; hoje?: boolean; range?: [number, number] } = {};
      const b: Record<string, unknown> = {
        select(_c: string, o?: { head?: boolean }) {
          op.head = Boolean(o?.head);
          return b;
        },
        eq(col: string, v: string) {
          if (col === "outcome" && v === "agiu") op.agiu = true;
          return b;
        },
        gte(_c: string, v: string) {
          if (v === "HOJE") op.hoje = true;
          return b;
        },
        not: () => b,
        in: () => b,
        or: () => b,
        order: () => b,
        range(de: number, ate: number) {
          op.range = [de, ate];
          return b;
        },
        then(res: (v: unknown) => unknown) {
          if (op.head) return Promise.resolve({ count: op.hoje ? hoje : op.agiu ? agiu : total, error: null }).then(res);
          const [de, ate] = op.range ?? [0, 999];
          const fim = Math.min(ate + 1, de + 1000);
          return Promise.resolve({ data: linhas.slice(de, fim), error: null }).then(res);
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;
}

describe("resumoDoAgente", () => {
  it("com 2500 execuções (> max_rows), os totais vêm completos", async () => {
    const r = await resumoDoAgente(fakeAdmin(2500, 900, 3), "org", "ag", {
      limite: 500,
      hoje: "HOJE",
      seteDias: "SETE",
    });
    expect(r).toEqual({ execucoes: 2500, agiu: 900, custo_usd_micros: 25000, limite_atingido_hoje: false });
  });

  it("limite atingido hoje quando as de hoje chegam ao limite", async () => {
    const r = await resumoDoAgente(fakeAdmin(10, 1, 500), "org", "ag", { limite: 500, hoje: "HOJE", seteDias: "SETE" });
    expect(r?.limite_atingido_hoje).toBe(true);
  });
});

describe("resumoDoAgente — o limite diário só conta agiu e nada_a_fazer", () => {
  it("cinco erros hoje não atingem um limite de 5", async () => {
    let filtroDoHoje: string[] | null = null;
    let filtroOr: string | null = null;
    const admin = {
      from() {
        const op: { head?: boolean; hoje?: boolean; in?: string[]; or?: string } = {};
        const b: Record<string, unknown> = {
          select(_c: string, o?: { head?: boolean }) {
            op.head = Boolean(o?.head);
            return b;
          },
          eq: () => b,
          gte(_c: string, v: string) {
            if (v === "HOJE") op.hoje = true;
            return b;
          },
          in(col: string, v: string[]) {
            if (col === "outcome") op.in = v;
            return b;
          },
          not: () => b,
          or(f: string) {
            op.or = f;
            return b;
          },
          order: () => b,
          range: () => b,
          then(res: (v: unknown) => unknown) {
            if (op.head && op.hoje) {
              filtroDoHoje = op.in ?? null;
              filtroOr = op.or ?? null;
              // 5 linhas `erro` hoje: só entram se não houver filtro de desfecho.
              // Erros genéricos (sem reason avaliacao_invalida) não casam com o filtro `or`.
              const n = op.or ? 0 : op.in ? op.in.filter((d) => d === "erro").length * 5 : 5;
              return Promise.resolve({ count: n, error: null }).then(res);
            }
            if (op.head) return Promise.resolve({ count: 0, error: null }).then(res);
            return Promise.resolve({ data: [], error: null }).then(res);
          },
        };
        return b;
      },
    } as unknown as SupabaseClient;
    const r = await resumoDoAgente(admin, "org", "ag", { limite: 5, hoje: "HOJE", seteDias: "SETE" });
    expect(r?.limite_atingido_hoje).toBe(false);
    // A conta do limite: os desfechos da lista OU erro de avaliação inválida (cobrada).
    expect(filtroDoHoje).toBeNull();
    expect(filtroOr).toBe("outcome.in.(agiu,nada_a_fazer,avaliacao),and(outcome.eq.erro,reason.in.(avaliacao_invalida))");
  });
});
