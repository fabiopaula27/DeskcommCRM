import { NextRequest, NextResponse } from "next/server";
import type * as ConfigReceita from "@/lib/prospecting/receita/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ role: vi.fn(), estado: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/prospecting/receita/config", async (orig) => ({
  ...(await orig<typeof ConfigReceita>()),
  lerEstadoConfigReceita: h.estado,
}));

import { GET as MUNICIPIOS } from "./route";
import { GET as CNAES } from "../cnaes/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn();
const req = (q: string) => new NextRequest(`http://localhost/api/v1/prospecting/receita/x${q}`);
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  h.role.mockReset().mockResolvedValue({ ok: true, user: { id: "u" }, org: { orgId: ORG } });
  h.estado.mockReset().mockResolvedValue({ estado: "ok", baseUrl: "https://r.exemplo.com", apiKey: "k" });
});
afterEach(() => vi.unstubAllGlobals());

describe("listas da Receita", () => {
  it("não-admin recebe 403 e a API não é chamada", async () => {
    h.role.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) });
    expect((await MUNICIPIOS(req("?uf=SP"))).status).toBe(403);
    expect((await CNAES(req("?q=pa"))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("409 sem integração", async () => {
    h.estado.mockResolvedValue({ estado: "ausente" });
    const r = await MUNICIPIOS(req("?uf=SP"));
    expect(r.status).toBe(409);
    expect((await r.json()).error.code).toBe("receita_nao_configurada");
    expect((await CNAES(req("?q=pa"))).status).toBe(409);
  });

  it("municípios: lê a org da sessão e devolve a lista", async () => {
    fetchMock.mockResolvedValue(json({ dados: [{ codigo: 7107, nome: "SAO PAULO", uf: "SP" }] }));
    const r = await MUNICIPIOS(req("?uf=SP,RJ"));
    expect(r.status).toBe(200);
    expect((await r.json()).data).toEqual([{ codigo: 7107, nome: "SAO PAULO", uf: "SP" }]);
    expect(h.estado).toHaveBeenCalledWith(expect.anything(), ORG);
    expect(String(fetchMock.mock.calls[0]![0])).toContain("/v1/municipios?uf=SP%2CRJ");
  });

  it("municípios sem UF válida é 422 sem chamar a API", async () => {
    const r = await MUNICIPIOS(req("?uf=xx1"));
    expect(r.status).toBe(422);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cnaes: devolve a busca; chave recusada vira receita_auth", async () => {
    fetchMock.mockResolvedValueOnce(json({ dados: [{ codigo: 1091102, descricao: "Padaria" }] }));
    const r = await CNAES(req("?q=padaria"));
    expect((await r.json()).data).toEqual([{ codigo: 1091102, descricao: "Padaria" }]);
    expect(String(fetchMock.mock.calls[0]![0])).toContain("/v1/cnaes?q=padaria");
    fetchMock.mockResolvedValueOnce(json({}, 401));
    const e = await CNAES(req("?q=x"));
    expect(e.status).toBe(422);
    expect((await e.json()).error.code).toBe("receita_auth");
  });
});
