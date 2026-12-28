/**
 * Planos em tokens, lado do cliente: a barra de uso em Plano e cobrança e a
 * faixa de 80%/100% no topo (spec 2026-12-28-planos-em-tokens, decisão 7).
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BarraDeTokens } from "@/components/cobranca/BarraDeTokens";
import { FaixaDeTokens } from "@/components/cobranca/FaixaDeTokens";
import { esquecerCacheDaFaixaDeTokens, faixaDeTokens, saldoParaAFaixa } from "@/lib/cobranca/faixa-de-tokens";
import type { SaldoDeTokens } from "@/lib/cobranca/tokens";

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

afterEach(cleanup);

const saldo = (o: Partial<SaldoDeTokens> = {}): SaldoDeTokens => ({
  cota_plano: 3_000_000,
  usado_no_ciclo: 1_200_000,
  extras_disponiveis: 500_000,
  restante: 2_300_000,
  inicio_do_ciclo: "2026-12-12T12:00:00Z",
  fim_do_ciclo: "2027-01-12T12:00:00Z",
  ...o,
});

describe("BarraDeTokens", () => {
  it("⭐ mostra uso, cota, renovação e extras", () => {
    const { container } = render(<BarraDeTokens saldo={saldo()} idioma="pt-BR" fuso="America/Sao_Paulo" />);
    expect(container.querySelector('[data-tokens="linha"]')?.textContent).toBe("1,2 mi de 3 mi tokens · renova em 12/01");
    expect(container.querySelector('[data-tokens="extras"]')?.textContent).toBe("Tokens extras: 500 mil");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
  });

  it("plano ilimitado: 'sem limite', sem barra", () => {
    render(<BarraDeTokens saldo={saldo({ cota_plano: null, restante: null })} idioma="pt-BR" />);
    expect(screen.getByText("Tokens de IA: sem limite")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});

describe("faixaDeTokens", () => {
  const a80 = saldo({ usado_no_ciclo: 2_400_000, restante: 600_000 + 500_000 });
  const a100 = saldo({ usado_no_ciclo: 3_000_000, extras_disponiveis: 0, restante: 0 });

  it("⭐ aparece para admin e manager; não para agent nem viewer", () => {
    expect(faixaDeTokens(a80, "admin")).toMatchObject({ limiar: 80, pct: 80, administra: true });
    expect(faixaDeTokens(a80, "manager")).toMatchObject({ limiar: 80, administra: false });
    expect(faixaDeTokens(a80, "agent")).toBeNull();
    expect(faixaDeTokens(a80, "viewer")).toBeNull();
  });
  it("100% quando nada resta; abaixo de 80% e ilimitado: nenhuma", () => {
    expect(faixaDeTokens(a100, "admin")).toMatchObject({ limiar: 100, pct: 100 });
    expect(faixaDeTokens(saldo(), "admin")).toBeNull();
    expect(faixaDeTokens(saldo({ cota_plano: null, restante: null }), "admin")).toBeNull();
    expect(faixaDeTokens(null, "admin")).toBeNull();
  });
});

describe("FaixaDeTokens", () => {
  it("admin vê o botão 'Comprar mais tokens' para o painel do plano", () => {
    render(<FaixaDeTokens faixa={{ limiar: 80, pct: 83, administra: true }} />);
    expect(screen.getByText("Você já usou 83% dos tokens de IA do plano neste ciclo.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Comprar mais tokens" }).getAttribute("href")).toBe("/app/settings/billing");
  });
  it("manager vê o aviso, sem botão que terminaria em 403", () => {
    render(<FaixaDeTokens faixa={{ limiar: 100, pct: 100, administra: false }} />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("saldoParaAFaixa", () => {
  beforeEach(() => esquecerCacheDaFaixaDeTokens());
  const admin = (resposta: { data?: unknown; error?: { message: string } | null }) => {
    const rpc = vi.fn(async () => ({ data: null, error: null, ...resposta }));
    return { admin: { rpc } as never, rpc };
  };

  it("lê uma vez por minuto por empresa", async () => {
    const { admin: a, rpc } = admin({ data: saldo() });
    await saldoParaAFaixa(a, "org", 1_000);
    await saldoParaAFaixa(a, "org", 30_000);
    expect(rpc).toHaveBeenCalledTimes(1);
    // A tela lê pela função SEM escrita (não grava nem trava ciclo).
    expect(rpc).toHaveBeenCalledWith("fn_saldo_de_tokens_leitura", { p_org: "org" });
    await saldoParaAFaixa(a, "org", 61_001);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("falha de leitura: sem faixa, sem cache", async () => {
    const { admin: a, rpc } = admin({ error: { message: "fora" } });
    expect(await saldoParaAFaixa(a, "org", 1_000)).toBeNull();
    await saldoParaAFaixa(a, "org", 2_000);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
