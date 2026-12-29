import { beforeEach, describe, expect, it, vi } from "vitest";

import { chamarModeloMedido, rastroDoModeloResolvido } from "@/lib/ai/chamada-medida";
import { aoEsgotarTokens, conferirSaldoDeTokens, TokensEsgotadosError } from "@/lib/cobranca/gate-de-tokens";
import { cobrancaLigadaComMemo } from "@/lib/instalacao/modulos";

vi.mock("@/lib/instalacao/modulos", () => ({ cobrancaLigadaComMemo: vi.fn() }));
vi.mock("@/lib/cobranca/gate-de-tokens", async (o) => ({
  ...(await o<typeof import("@/lib/cobranca/gate-de-tokens")>()),
  conferirSaldoDeTokens: vi.fn(),
  aoEsgotarTokens: vi.fn(async () => {}),
}));

const query = vi.fn();
const rastro = (chaveDaInstalacao: boolean) => ({
  db: { query } as never,
  organizationId: "org",
  purpose: "draft_suggestion",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  chaveDaInstalacao,
  contactId: "c1",
});

beforeEach(() => {
  vi.clearAllMocks();
  query.mockResolvedValue({ rows: [] });
  vi.mocked(cobrancaLigadaComMemo).mockResolvedValue(true);
  vi.mocked(conferirSaldoDeTokens).mockResolvedValue("liberado");
});

const linhas = () => query.mock.calls.map((c) => c[1] as unknown[]);

describe("chamarModeloMedido", () => {
  it("chave da instalação, cota esgotada: recusa antes de chamar, avisa e grava a recusa", async () => {
    vi.mocked(conferirSaldoDeTokens).mockResolvedValue("esgotado");
    const chamar = vi.fn();
    await expect(chamarModeloMedido(rastro(true), chamar)).rejects.toBeInstanceOf(TokensEsgotadosError);
    expect(chamar).not.toHaveBeenCalled();
    expect(aoEsgotarTokens).toHaveBeenCalledWith("org");
    expect(linhas()[0]).toEqual(expect.arrayContaining(["org", "erro", "tokens_esgotados", true]));
  });

  it("chave da organização nunca consulta a cota, mas registra o uso", async () => {
    vi.mocked(conferirSaldoDeTokens).mockResolvedValue("esgotado");
    const r = await chamarModeloMedido(rastro(false), async () => ({
      text: "ok",
      usage: { inputTokens: 100, outputTokens: 20 },
    }));
    expect(r.text).toBe("ok");
    expect(conferirSaldoDeTokens).not.toHaveBeenCalled();
    const l = linhas()[0]!;
    expect(l.slice(0, 7)).toEqual(["org", "c1", "draft_suggestion", "anthropic", "claude-sonnet-4-6", 100, 20]);
    expect(l.at(-1)).toBe(false);
  });

  it("chave da instalação com saldo: chama e grava tokens com chave_da_instalacao", async () => {
    await chamarModeloMedido(rastro(true), async () => ({ usage: { inputTokens: 5, outputTokens: 7 } }));
    const l = linhas()[0]!;
    expect(l[5]).toBe(5);
    expect(l[6]).toBe(7);
    expect(l.at(-1)).toBe(true);
  });

  it("cobrança desligada não consulta saldo", async () => {
    vi.mocked(cobrancaLigadaComMemo).mockResolvedValue(false);
    await chamarModeloMedido(rastro(true), async () => ({}));
    expect(conferirSaldoDeTokens).not.toHaveBeenCalled();
  });

  it("falha aberta: erro no gate deixa a chamada sair; erro ao gravar não derruba", async () => {
    vi.mocked(cobrancaLigadaComMemo).mockRejectedValue(new Error("banco fora"));
    query.mockRejectedValue(new Error("insert falhou"));
    await expect(chamarModeloMedido(rastro(true), async () => ({ text: "x" }))).resolves.toEqual({ text: "x" });
  });

  it("erro do provedor é gravado e relançado intacto", async () => {
    const erro = new Error("401");
    await expect(chamarModeloMedido(rastro(false), async () => Promise.reject(erro))).rejects.toBe(erro);
    expect(linhas()[0]).toEqual(expect.arrayContaining(["erro", "erro_do_provedor"]));
  });

  it("embed: usage.tokens vira input_tokens", async () => {
    await chamarModeloMedido(rastro(false), async () => ({ usage: { tokens: 42 } }));
    expect(linhas()[0]![5]).toBe(42);
  });
});

describe("rastroDoModeloResolvido", () => {
  it("origem padrao é a chave da instalação; binding e credencial não", () => {
    const d = { organizationId: "o", purpose: "p" };
    expect(rastroDoModeloResolvido({ query } as never, { modelId: "anthropic/claude-x", origem: "padrao", provider: "" }, d)).toMatchObject({
      chaveDaInstalacao: true,
      provider: "anthropic",
    });
    expect(rastroDoModeloResolvido({ query } as never, { modelId: "gpt-5", origem: "binding", provider: "openai" }, d).chaveDaInstalacao).toBe(false);
  });
});
