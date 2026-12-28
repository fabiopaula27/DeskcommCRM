import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoFalso, type BancoFalso } from "@/tests/helpers/banco-falso-da-cobranca";

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const h = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.admin }));

import { aoEsgotarTokens, esquecerAvisosDeTokens } from "./gate-de-tokens";

const ORG = "11111111-1111-4111-8111-111111111111";
const ZERADO = {
  cota_plano: 1_000_000, usado_no_ciclo: 1_000_000, extras_disponiveis: 0, restante: 0,
  inicio_do_ciclo: "2026-12-01T00:00:00Z", fim_do_ciclo: "2027-01-01T00:00:00Z",
};

let banco: BancoFalso;
let saldo: unknown;
const avisos = () => banco.rpcs.filter((r) => r.nome === "fn_cobranca_avisar_tokens");
const leituras = () => banco.rpcs.filter((r) => r.nome === "fn_saldo_de_tokens");

beforeEach(() => {
  esquecerAvisosDeTokens();
  saldo = ZERADO;
  banco = bancoFalso(
    () => ({ data: { locale: "pt-BR" } }),
    (nome) => (nome === "fn_saldo_de_tokens" ? { data: saldo } : { data: true }),
  );
  h.admin = banco.cliente;
});

describe("aoEsgotarTokens", () => {
  it("⭐ abre o aviso de 100% e, nas recusas seguintes, nem lê o saldo de novo", async () => {
    await aoEsgotarTokens(ORG, 1_000);
    await aoEsgotarTokens(ORG, 2_000);
    await aoEsgotarTokens(ORG, 3_000);
    expect(avisos()).toHaveLength(1);
    expect(avisos()[0].args).toMatchObject({ p_org: ORG, p_limiar: 100, p_inicio_do_ciclo: ZERADO.inicio_do_ciclo });
    expect(leituras()).toHaveLength(1);
  });

  it("aviso não aberto (RPC devolveu false): não memoriza, a próxima recusa tenta de novo", async () => {
    banco = bancoFalso(
      () => ({ data: { locale: "pt-BR" } }),
      (nome) => (nome === "fn_saldo_de_tokens" ? { data: saldo } : { data: false }),
    );
    h.admin = banco.cliente;
    await aoEsgotarTokens(ORG, 1_000);
    await aoEsgotarTokens(ORG, 2_000);
    expect(leituras()).toHaveLength(2);
    expect(avisos()).toHaveLength(2);
  });

  it("depois de 1 hora volta a perguntar (o banco ainda deduplica)", async () => {
    await aoEsgotarTokens(ORG, 1_000);
    await aoEsgotarTokens(ORG, 1_000 + 3_600_001);
    expect(leituras()).toHaveLength(2);
  });

  it("saldo que já voltou (crédito do admin): não avisa", async () => {
    saldo = { ...ZERADO, restante: 500_000 };
    await aoEsgotarTokens(ORG, 1_000);
    expect(avisos()).toHaveLength(0);
  });

  it("falha ao ler o saldo: não lança e não memoriza (a próxima recusa tenta de novo)", async () => {
    const quebrado = bancoFalso(() => ({}), () => ({ error: { message: "fora" } }));
    h.admin = quebrado.cliente;
    await expect(aoEsgotarTokens(ORG, 1_000)).resolves.toBeUndefined();
    await aoEsgotarTokens(ORG, 2_000);
    expect(quebrado.rpcs.filter((r) => r.nome === "fn_saldo_de_tokens")).toHaveLength(2);
  });
});
