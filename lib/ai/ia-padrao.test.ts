import { describe, expect, it, vi } from "vitest";

import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/erros-de-orcamento";

import {
  avisarIaPadraoAusente,
  IaPadraoNaoConfiguradaError,
  iaPadraoDasLinhas,
  lerIaPadraoPeloPool,
  TITULO_IA_PADRAO_AUSENTE,
} from "./ia-padrao";

describe("IA padrão da instalação", () => {
  it("par completo vira { provider, model }", () => {
    expect(
      iaPadraoDasLinhas([
        { chave: "IA_PADRAO_PROVEDOR", valor: "anthropic" },
        { chave: "IA_PADRAO_MODELO", valor: "claude-sonnet-4-6" },
      ]),
    ).toEqual({ provider: "anthropic", model: "claude-sonnet-4-6" });
  });

  it("metade faltando ou vazia = não configurada", () => {
    expect(iaPadraoDasLinhas([{ chave: "IA_PADRAO_PROVEDOR", valor: "anthropic" }])).toBeNull();
    expect(
      iaPadraoDasLinhas([
        { chave: "IA_PADRAO_PROVEDOR", valor: "anthropic" },
        { chave: "IA_PADRAO_MODELO", valor: "  " },
      ]),
    ).toBeNull();
  });

  it("leitura que falha = não configurada (nunca lança)", async () => {
    const db = { query: vi.fn().mockRejectedValue(new Error("42P01")) };
    await expect(lerIaPadraoPeloPool(db as never)).resolves.toBeNull();
  });

  it("a recusa é tratada como as outras recusas deliberadas (handoff, fila terminal)", () => {
    const e = new IaPadraoNaoConfiguradaError();
    expect(e).toBeInstanceOf(LlmBudgetExceededError);
    expect(e.terminal).toBe(true);
    expect(e.code).toBe("ia_padrao_nao_configurada");
  });

  it("o aviso na Central deduplica pelo título, um aberto por org, e nunca lança", async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await avisarIaPadraoAusente(db as never, "org-1");
    const [sql, params] = db.query.mock.calls[0]!;
    expect(sql).toMatch(/where not exists/);
    expect(params).toEqual(["org-1", TITULO_IA_PADRAO_AUSENTE, expect.any(String)]);
    db.query.mockRejectedValueOnce(new Error("x"));
    await expect(avisarIaPadraoAusente(db as never, "org-1")).resolves.toBeUndefined();
  });
});
