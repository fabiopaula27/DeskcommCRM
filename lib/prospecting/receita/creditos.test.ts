import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/env", () => ({ env: {} }));

import { criarClienteReceita } from "./cliente";
import { registrarCreditos } from "./config";

const resposta = (corpo: unknown) => vi.fn(async () => new Response(JSON.stringify(corpo), { status: 200 }));
const cliente = (corpo: unknown) =>
  criarClienteReceita({ baseUrl: "https://r.exemplo.com", apiKey: "k", fetchImpl: resposta(corpo) });

describe("saldo de créditos da Receita", () => {
  it("a página e o teste de conexão devolvem o saldo", async () => {
    const corpo = { dados: [], creditos_restantes: 96.75 };
    expect((await cliente(corpo).listarEmpresas({} as never)).creditosRestantes).toBe(96.75);
    expect((await cliente(corpo).testar()).creditosRestantes).toBe(96.75);
  });

  it("saldo ausente ou fora do formato não derruba a consulta", async () => {
    expect((await cliente({ dados: [] }).testar()).creditosRestantes).toBeUndefined();
    expect((await cliente({ dados: [], creditos_restantes: "x" }).testar()).creditosRestantes).toBeUndefined();
  });

  it("grava filtrando a organização; sem saldo não toca no banco; erro não sobe", async () => {
    const eq = vi.fn(async () => ({ error: null }));
    const update = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ update }));
    await registrarCreditos({ from } as never, "org-1", undefined);
    expect(from).not.toHaveBeenCalled();
    await registrarCreditos({ from } as never, "org-1", 0);
    expect(from).toHaveBeenCalledWith("prospecting_receita_settings");
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ creditos_restantes: 0 }));
    expect(eq).toHaveBeenCalledWith("organization_id", "org-1");
    eq.mockRejectedValueOnce(new Error("fora"));
    await expect(registrarCreditos({ from } as never, "org-1", 1)).resolves.toBeUndefined();
  });
});
