import { describe, expect, it, vi } from "vitest";
import { criarClienteReceita, ReceitaApiError } from "./cliente";
import { filtrosReceitaSchema } from "./filtros";

const f = filtrosReceitaSchema.parse({ cnae: [4711302], uf: ["SP"] });
const empresa = {
  cnpj: "12345678000195", razao_social: "X LTDA", nome_fantasia: null, situacao: 2,
  matriz_filial: 1, porte: 1, mei: false, simples: true, cnae_principal: 4711302,
  uf: "SP", municipio: 7107, email: "a@x.com", telefone: "11999999999", data_abertura: "2020-01-01",
};
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const cli = (fetchImpl: typeof fetch, baseUrl = "https://api.exemplo.com") =>
  criarClienteReceita({ baseUrl, apiKey: "lcn_segredo", fetchImpl });

describe("cliente da Receita", () => {
  it("lista com Bearer, sem a chave na URL, e lê cursor", async () => {
    const fn = vi.fn(async () => json({ dados: [empresa], proximo_cursor: "12345678000195" }));
    const r = await cli(fn as unknown as typeof fetch).listarEmpresas(f, null, 50);
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("https://api.exemplo.com/v1/empresas?");
    expect(url).toContain("cnae=4711302");
    expect(url).toContain("limite=50");
    expect(url).not.toContain("lcn_segredo");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer lcn_segredo");
    expect(init.redirect).toBe("error");
    expect(r.empresas).toHaveLength(1);
    expect(r.proximo).toBe("12345678000195");
  });

  it("envia o cursor e devolve proximo null no fim", async () => {
    const fn = vi.fn(async () => json({ dados: [], proximo_cursor: null }));
    const r = await cli(fn as unknown as typeof fetch).listarEmpresas(f, "999");
    expect((fn.mock.calls[0] as unknown as [string])[0]).toContain("cursor=999");
    expect(r.proximo).toBeNull();
  });

  it("detalha com sócios", async () => {
    const fn = vi.fn(async () =>
      json({ ...empresa, socios: [{ nome: "Ana", qualificacao: 49, qualificacao_desc: "Sócio-Administrador", data_entrada: "2020-01-01" }] }),
    );
    const r = await cli(fn as unknown as typeof fetch).detalharEmpresa("12.345.678/0001-95");
    expect((fn.mock.calls[0] as unknown as [string])[0]).toBe("https://api.exemplo.com/v1/empresas/12345678000195");
    expect(r.socios[0]).toEqual({ nome: "Ana", qualificacao: 49, qualificacao_descricao: "Sócio-Administrador" });
  });

  it.each([
    [401, "auth"], [403, "forbidden"], [503, "unavailable"], [500, "unavailable"],
  ])("status %i vira %s", async (status, kind) => {
    const fn = async () => json({ erro: "x lcn_segredo" }, status);
    const e = await cli(fn as unknown as typeof fetch).testar().catch((x) => x);
    expect(e).toBeInstanceOf(ReceitaApiError);
    expect(e.kind).toBe(kind);
    expect(e.escopo).toBe("campanha");
    expect(e.message).not.toContain("lcn_segredo");
  });

  it("429 com Retry-After", async () => {
    const fn = async () => json({}, 429, { "Retry-After": "30" });
    const e = await cli(fn as unknown as typeof fetch).testar().catch((x) => x);
    expect(e.kind).toBe("rate_limit");
    expect(e.retryAfterMs).toBe(30000);
    expect(e.escopo).toBe("campanha");
  });

  it("falha de rede/timeout vira unavailable", async () => {
    const fn = async () => { throw new DOMException("t", "TimeoutError"); };
    const e = await cli(fn as unknown as typeof fetch).testar().catch((x) => x);
    expect(e.kind).toBe("unavailable");
  });

  it("resposta fora do schema vira invalid", async () => {
    const fn = async () => json({ foo: 1 });
    const e = await cli(fn as unknown as typeof fetch).listarEmpresas(f).catch((x) => x);
    expect(e.kind).toBe("invalid");
    expect(e.escopo).toBe("campanha");
  });

  it("recusa baseUrl http (fora de localhost) e inválida", () => {
    for (const u of ["http://api.exemplo.com", "lixo", "ftp://x.com"]) {
      expect(() => criarClienteReceita({ baseUrl: u, apiKey: "k" })).toThrow(ReceitaApiError);
    }
    expect(() => criarClienteReceita({ baseUrl: "http://localhost:8000", apiKey: "k" })).not.toThrow();
  });
});
