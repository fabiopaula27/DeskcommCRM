import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoFalso, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { avisarTokens, avisarTokensDaRodada, limiarAtingido } from "./avisos-de-tokens";
import type { SaldoDeTokens } from "./tokens";

const INICIO = "2026-12-01T00:00:00Z";
const saldo = (o: Partial<SaldoDeTokens> = {}): SaldoDeTokens => ({
  cota_plano: 1_000_000,
  usado_no_ciclo: 0,
  extras_disponiveis: 0,
  restante: 1_000_000,
  inicio_do_ciclo: INICIO,
  fim_do_ciclo: "2027-01-01T00:00:00Z",
  ...o,
});

describe("limiarAtingido", () => {
  it("abaixo de 80%: nenhum", () => {
    expect(limiarAtingido(saldo({ usado_no_ciclo: 790_000, restante: 210_000 }))).toBeNull();
  });
  it("80% ou mais com saldo: 80", () => {
    expect(limiarAtingido(saldo({ usado_no_ciclo: 800_000, restante: 200_000 }))).toBe(80);
  });
  it("sem nada restante: 100", () => {
    expect(limiarAtingido(saldo({ usado_no_ciclo: 1_000_000, restante: 0 }))).toBe(100);
  });
  it("passou da cota mas há extras: ainda 80, não 100", () => {
    expect(limiarAtingido(saldo({ usado_no_ciclo: 1_100_000, extras_disponiveis: 400_000, restante: 400_000 }))).toBe(80);
  });
  it("ilimitado: nunca avisa", () => {
    expect(limiarAtingido(saldo({ cota_plano: null, restante: null, usado_no_ciclo: 9e9 }))).toBeNull();
  });
});

describe("avisarTokens", () => {
  let banco: BancoFalso;
  let jaAvisado: boolean;
  beforeEach(() => {
    jaAvisado = false;
    banco = bancoFalso(
      () => ({}),
      (nome): Resposta => {
        if (nome !== "fn_cobranca_avisar_tokens") return {};
        const ganhou = !jaAvisado;
        jaAvisado = true;
        return { data: ganhou };
      },
    );
  });

  it("⭐ grava um aviso por ciclo e limiar: a segunda chamada não ganha", async () => {
    const s = saldo({ usado_no_ciclo: 800_000, restante: 200_000 });
    expect(await avisarTokens(banco.cliente as never, "org-1", 80, s, "pt-BR")).toBe(true);
    expect(await avisarTokens(banco.cliente as never, "org-1", 80, s, "pt-BR")).toBe(false);
    const [primeira] = banco.rpcs;
    expect(primeira.args).toMatchObject({ p_org: "org-1", p_limiar: 80, p_inicio_do_ciclo: INICIO });
    expect(String(primeira.args.p_titulo)).toContain("80%");
    expect(String(primeira.args.p_corpo)).toContain("800 mil");
  });

  it("100%: título de esgotado, no idioma da empresa", async () => {
    await avisarTokens(banco.cliente as never, "org-1", 100, saldo({ usado_no_ciclo: 1_000_000, restante: 0 }), "es");
    expect(String(banco.rpcs[0].args.p_titulo)).toMatch(/agotaron/);
  });

  it("sem ciclo (ilimitado): não chama o banco", async () => {
    expect(await avisarTokens(banco.cliente as never, "org-1", 80, saldo({ inicio_do_ciclo: null }), "pt-BR")).toBe(false);
    expect(banco.rpcs).toHaveLength(0);
  });

  it("erro do banco vira false, nunca lança", async () => {
    const b = bancoFalso(() => ({}), () => ({ data: null, error: { code: "42501", message: "x" } }));
    expect(await avisarTokens(b.cliente as never, "org-1", 80, saldo(), "pt-BR")).toBe(false);
  });
});

describe("avisarTokensDaRodada", () => {
  interface Mundo {
    saldos: Record<string, SaldoDeTokens | "erro">;
    status: Record<string, string>;
  }
  let m: Mundo;
  const avisados = new Set<string>();

  function responder(c: Cadeia): Resposta {
    if (c.tabela === "cobranca_planos") return { data: [{ id: "p1", tokens_ia_mes: 1_000_000 }] };
    if (c.tabela === "organizations") return { data: Object.keys(m.saldos).map((id) => ({ id, status: m.status[id] ?? "active", locale: "pt-BR" })) };
    return { data: Object.keys(m.saldos).map((organization_id) => ({ organization_id, plano_id: "p1" })) };
  }
  function rpc(nome: string, args: Record<string, unknown>): Resposta {
    if (nome === "fn_saldo_de_tokens") {
      const s = m.saldos[String(args.p_org)];
      return s === "erro" ? { error: { message: "fora" } } : { data: s };
    }
    if (nome === "fn_cobranca_avisar_tokens") {
      const chave = `${args.p_org}:${args.p_limiar}:${args.p_inicio_do_ciclo}`;
      const ganhou = !avisados.has(chave);
      avisados.add(chave);
      return { data: ganhou };
    }
    return {};
  }

  beforeEach(() => {
    avisados.clear();
    m = { saldos: {}, status: {} };
  });

  it("⭐ avisa 80% uma vez só no mesmo ciclo, mesmo com a rodada passando duas vezes", async () => {
    m.saldos.A = saldo({ usado_no_ciclo: 850_000, restante: 150_000 });
    const banco = bancoFalso(responder, rpc);
    expect(await avisarTokensDaRodada(banco.cliente as never)).toBe(1);
    expect(await avisarTokensDaRodada(banco.cliente as never)).toBe(0);
  });

  it("100% idem; quem está abaixo de 80% e quem não opera não recebem; leitura que falha não derruba a rodada", async () => {
    m.saldos.A = saldo({ usado_no_ciclo: 1_000_000, restante: 0 });
    m.saldos.B = saldo({ usado_no_ciclo: 100, restante: 999_900 });
    m.saldos.C = saldo({ usado_no_ciclo: 900_000, restante: 100_000 });
    m.status.C = "suspended";
    m.saldos.D = "erro";
    const banco = bancoFalso(responder, rpc);
    expect(await avisarTokensDaRodada(banco.cliente as never)).toBe(1);
    expect(banco.rpcs.filter((r) => r.nome === "fn_cobranca_avisar_tokens").map((r) => [r.args.p_org, r.args.p_limiar])).toEqual([["A", 100]]);
  });
});
