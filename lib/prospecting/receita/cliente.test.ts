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

  it("404 vira not_found com escopo candidato; 400 vira invalid", async () => {
    const e404 = await cli((async () => json({ erro: "x" }, 404)) as unknown as typeof fetch).testar().catch((x) => x);
    expect(e404.kind).toBe("not_found");
    expect(e404.status).toBe(404);
    expect(e404.escopo).toBe("candidato");
    const e400 = await cli((async () => json({ erro: "x" }, 400)) as unknown as typeof fetch).testar().catch((x) => x);
    expect(e400.kind).toBe("invalid");
    expect(e400.escopo).toBe("campanha");
  });

  it("Retry-After ausente vale 60s e o excesso é cortado em 15 min", async () => {
    const sem = await cli((async () => json({}, 429)) as unknown as typeof fetch).testar().catch((x) => x);
    expect(sem.retryAfterMs).toBe(60000);
    const lixo = await cli((async () => json({}, 429, { "Retry-After": "abc" })) as unknown as typeof fetch).testar().catch((x) => x);
    expect(lixo.retryAfterMs).toBe(60000);
    const alto = await cli((async () => json({}, 429, { "Retry-After": "99999" })) as unknown as typeof fetch).testar().catch((x) => x);
    expect(alto.retryAfterMs).toBe(900000);
  });

  it("CNPJ sem 14 dígitos não chama o fetch", async () => {
    const fn = vi.fn();
    const e = await cli(fn as unknown as typeof fetch).detalharEmpresa("123").catch((x) => x);
    expect(e).toBeInstanceOf(ReceitaApiError);
    expect(e.kind).toBe("invalid");
    expect(fn).not.toHaveBeenCalled();
  });

  it("situacao padrão ATIVA vai na URL e limite é limitado a 1..500", async () => {
    const fn = vi.fn(async () => json({ dados: [], proximo_cursor: null }));
    const c = cli(fn as unknown as typeof fetch);
    await c.listarEmpresas(f, null, 9999);
    await c.listarEmpresas(f, null, 0);
    const urls = fn.mock.calls.map((x) => (x as unknown as [string])[0]);
    expect(urls[0]).toContain("situacao=ATIVA");
    expect(urls[0]).toContain("limite=500");
    expect(urls[1]).toContain("limite=1");
  });

  it("lista municípios das UFs pedidas", async () => {
    const fn = vi.fn(async () => json({ dados: [{ codigo: 7107, nome: "SAO PAULO", uf: "SP" }] }));
    const r = await cli(fn as unknown as typeof fetch).listarMunicipios(["sp", "RJ", "SP"]);
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.exemplo.com/v1/municipios?uf=SP%2CRJ");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer lcn_segredo");
    expect(r).toEqual([{ codigo: 7107, nome: "SAO PAULO", uf: "SP" }]);
  });

  it("municípios sem UF válida não chama a API", async () => {
    const fn = vi.fn();
    const e = await cli(fn as unknown as typeof fetch).listarMunicipios(["XX1"]).catch((x) => x);
    expect(e).toBeInstanceOf(ReceitaApiError);
    expect(e.kind).toBe("invalid");
    expect(fn).not.toHaveBeenCalled();
  });

  it("busca CNAEs por texto", async () => {
    const fn = vi.fn(async () => json({ dados: [{ codigo: 4711302, descricao: "Comércio varejista" }] }));
    const r = await cli(fn as unknown as typeof fetch).buscarCnaes("  padaria ");
    expect((fn.mock.calls[0] as unknown as [string])[0]).toBe("https://api.exemplo.com/v1/cnaes?q=padaria");
    expect(r).toEqual([{ codigo: 4711302, descricao: "Comércio varejista" }]);
  });

  it("resposta de CNAE fora do formato vira invalid; 401 vira auth", async () => {
    const ruim = await cli((async () => json({ dados: [{ codigo: "x" }] })) as unknown as typeof fetch)
      .buscarCnaes("a").catch((x) => x);
    expect(ruim.kind).toBe("invalid");
    const auth = await cli((async () => json({}, 401)) as unknown as typeof fetch).buscarCnaes("a").catch((x) => x);
    expect(auth.kind).toBe("auth");
  });
});

describe("contarEmpresas", () => {
  it("chama /v1/empresas/contagem com os mesmos filtros, sem limite nem cursor", async () => {
    const fn = vi.fn(async () => json({ total: 3420 }));
    const total = await cli(fn as unknown as typeof fetch).contarEmpresas(f);
    const [url] = fn.mock.calls[0] as unknown as [string];
    expect(url).toContain("https://api.exemplo.com/v1/empresas/contagem?");
    expect(url).toContain("cnae=4711302");
    expect(url).toContain("uf=SP");
    expect(url).not.toContain("limite=");
    expect(url).not.toContain("lcn_segredo");
    expect(total).toBe(3420);
  });

  it("404 (API antiga) e resposta torta viram erro tipado", async () => {
    const e404 = await cli((async () => json({}, 404)) as unknown as typeof fetch).contarEmpresas(f).catch((x) => x);
    expect(e404).toBeInstanceOf(ReceitaApiError);
    const torta = await cli((async () => json({ total: "x" })) as unknown as typeof fetch).contarEmpresas(f).catch((x) => x);
    expect(torta).toBeInstanceOf(ReceitaApiError);
  });
});
