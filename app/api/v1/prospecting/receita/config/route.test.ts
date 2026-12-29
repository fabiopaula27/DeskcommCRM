import { NextRequest, NextResponse } from "next/server";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  audit: vi.fn(),
  upsert: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  removidas: 1,
  linha: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/env", () => ({ env: { AI_CRED_AES_KEY: Buffer.alloc(32, 7).toString("base64") } }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.linha, error: null }) }) }),
      upsert: h.upsert,
      update: (v: unknown) => ({ eq: async () => h.update(v) }),
      delete: () => ({
        eq: () => ({
          select: async () => ({ data: Array.from({ length: h.removidas }, () => ({})), error: h.remove().error }),
        }),
      }),
    }),
  }),
}));

import { DELETE, GET, PUT } from "./route";
import { POST as TESTAR } from "./testar/route";
import { encryptKey, bufToBytea } from "@/lib/crypto/aes_gcm";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHAVE = "chave-secreta-da-receita-1234";

function put(body: unknown) {
  return new NextRequest("http://localhost/api/v1/prospecting/receita/config", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  h.role.mockReset().mockResolvedValue({ ok: true, user: { id: "u-1" }, org: { orgId: ORG } });
  h.audit.mockReset();
  h.upsert.mockReset().mockResolvedValue({ error: null });
  h.update.mockReset().mockReturnValue({ error: null });
  h.remove.mockReset().mockReturnValue({ error: null });
  h.linha = null;
  h.removidas = 1;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const pagina = () => new Response(JSON.stringify({ dados: [] }), { status: 200 });

describe("config da Receita", () => {
  it("agent recebe 403 e nada é lido nem gravado", async () => {
    h.role.mockResolvedValue({ ok: false, response: NextResponse.json({ error: { code: "forbidden_role" } }, { status: 403 }) });
    expect((await GET()).status).toBe(403);
    expect((await PUT(put({ base_url: "https://r.exemplo.com", api_key: CHAVE }))).status).toBe(403);
    expect((await DELETE()).status).toBe(403);
    expect((await TESTAR()).status).toBe(403);
    expect(h.upsert).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("PUT testa, grava cifrado, audita e a resposta nunca contém a chave", async () => {
    fetchMock.mockResolvedValue(pagina());
    const res = await PUT(put({ base_url: "https://r.exemplo.com/", api_key: CHAVE }));
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain(CHAVE);
    const linha = h.upsert.mock.calls[0]![0];
    expect(linha.organization_id).toBe(ORG);
    expect(linha.base_url).toBe("https://r.exemplo.com");
    expect(linha.api_key_last4).toBe("1234");
    expect(JSON.stringify(linha)).not.toContain(CHAVE);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "prospecting.receita_config_updated", organizationId: ORG }));
    expect(JSON.stringify(h.audit.mock.calls)).not.toContain(CHAVE);
  });

  it("http em produção -> 422 receita_invalida, nada gravado", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = await PUT(put({ base_url: "http://exemplo.com", api_key: CHAVE }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("receita_invalida");
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("teste de conexão com 401 -> 422 receita_auth e nada gravado", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    const res = await PUT(put({ base_url: "https://r.exemplo.com", api_key: CHAVE }));
    expect(res.status).toBe(422);
    const corpo = await res.json();
    expect(corpo.error.code).toBe("receita_auth");
    expect(JSON.stringify(corpo)).not.toContain(CHAVE);
    expect(h.upsert).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("organization_id no body -> 422", async () => {
    const res = await PUT(put({ base_url: "https://r.exemplo.com", api_key: CHAVE, organization_id: ORG }));
    expect(res.status).toBe(422);
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("sem api_key e sem configuração anterior -> 422", async () => {
    const res = await PUT(put({ base_url: "https://r.exemplo.com" }));
    expect(res.status).toBe(422);
  });

  it("sem api_key mantém a chave atual (decifrada para o teste)", async () => {
    const c = encryptKey(CHAVE);
    h.linha = {
      base_url: "https://r.exemplo.com",
      api_key_ciphertext: bufToBytea(c.ciphertext),
      api_key_iv: bufToBytea(c.iv),
      api_key_tag: bufToBytea(c.tag),
    };
    fetchMock.mockResolvedValue(pagina());
    const res = await PUT(put({ base_url: "https://r.exemplo.com/v2" }));
    expect(res.status).toBe(200);
    expect(JSON.stringify(fetchMock.mock.calls[0])).toContain(CHAVE);
    expect(h.upsert.mock.calls[0]![0].api_key_last4).toBe("1234");
  });

  it("GET devolve só campos não secretos", async () => {
    h.linha = { base_url: "https://r.exemplo.com", api_key_last4: "1234", last_check_at: null, last_check_error: null };
    const corpo = await (await GET()).json();
    expect(corpo.data).toEqual({
      configurado: true, base_url: "https://r.exemplo.com", api_key_last4: "1234", last_check_at: null, last_check_error: null,
      creditos_restantes: null, creditos_lidos_em: null,
    });
  });

  it("testar registra erro curto sem URL nem chave", async () => {
    const c = encryptKey(CHAVE);
    h.linha = {
      base_url: "https://r.exemplo.com",
      api_key_ciphertext: bufToBytea(c.ciphertext),
      api_key_iv: bufToBytea(c.iv),
      api_key_tag: bufToBytea(c.tag),
    };
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    const corpo = await (await TESTAR()).json();
    expect(corpo.data.ok).toBe(false);
    const gravado = h.update.mock.calls[0]![0].last_check_error as string;
    expect(gravado).not.toMatch(/exemplo\.com|http|1234/);
    expect(corpo.data.erro).toBe(gravado);
  });

  it("PUT grava o saldo que veio no teste de conexão", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ dados: [], creditos_restantes: 96.75 }), { status: 200 }));
    await PUT(put({ base_url: "https://r.exemplo.com", api_key: CHAVE }));
    const linha = h.upsert.mock.calls[0]![0];
    expect(linha.creditos_restantes).toBe(96.75);
    expect(linha.creditos_lidos_em).toEqual(expect.any(String));
  });

  it("testar grava o saldo depois do resultado do teste", async () => {
    h.linha = linhaCifrada("https://r.exemplo.com");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ dados: [], creditos_restantes: 3 }), { status: 200 }));
    await TESTAR();
    expect(h.update).toHaveBeenLastCalledWith(expect.objectContaining({ creditos_restantes: 3 }));
  });

  it("DELETE remove e audita", async () => {
    expect((await DELETE()).status).toBe(200);
    expect(h.remove).toHaveBeenCalled();
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "prospecting.receita_config_removed" }));
  });

  const linhaCifrada = (base_url: string) => {
    const c = encryptKey(CHAVE);
    return {
      base_url,
      api_key_ciphertext: bufToBytea(c.ciphertext),
      api_key_iv: bufToBytea(c.iv),
      api_key_tag: bufToBytea(c.tag),
    };
  };

  it("trocar o endereço sem api_key -> 422 receita_chave_obrigatoria e a chave guardada não sai", async () => {
    h.linha = linhaCifrada("https://r.exemplo.com");
    const res = await PUT(put({ base_url: "https://outro.exemplo.net" }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("receita_chave_obrigatoria");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("mesmo endereço (origem) sem api_key segue válido, mesmo com caminho diferente", async () => {
    h.linha = linhaCifrada("https://r.exemplo.com/api");
    fetchMock.mockResolvedValue(pagina());
    expect((await PUT(put({ base_url: "https://r.exemplo.com/v2" }))).status).toBe(200);
  });

  it.each(["http://169.254.169.254/x", "https://metadata.google.internal", "https://[fe80::1]"])(
    "endereço de metadados/link-local %s -> 422 receita_invalida sem chamar a rede",
    async (url) => {
      const res = await PUT(put({ base_url: url, api_key: CHAVE }));
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("receita_invalida");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("http://localhost é aceito fora de produção", async () => {
    fetchMock.mockResolvedValue(pagina());
    expect((await PUT(put({ base_url: "http://localhost:8000", api_key: CHAVE }))).status).toBe(200);
  });

  it("host privado comum (mesmo servidor) continua permitido", async () => {
    fetchMock.mockResolvedValue(pagina());
    expect((await PUT(put({ base_url: "https://10.0.0.5", api_key: CHAVE }))).status).toBe(200);
  });

  it("sem cifra disponível, a rede nem é chamada", async () => {
    const env = await import("@/lib/env");
    const antes = env.env.AI_CRED_AES_KEY;
    (env.env as { AI_CRED_AES_KEY?: string }).AI_CRED_AES_KEY = undefined;
    vi.resetModules();
    try {
      const { PUT: PUT2 } = await import("./route");
      const res = await PUT2(put({ base_url: "https://r.exemplo.com", api_key: CHAVE }));
      expect(res.status).toBe(503);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      (env.env as { AI_CRED_AES_KEY?: string }).AI_CRED_AES_KEY = antes;
    }
  });

  it("DELETE sem linha existente não audita", async () => {
    h.removidas = 0;
    expect((await DELETE()).status).toBe(200);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("linha existe mas não decifra -> 409 receita_chave_ilegivel (PUT sem chave e testar)", async () => {
    h.linha = { base_url: "https://r.exemplo.com", api_key_ciphertext: "\\x00", api_key_iv: "\\x00", api_key_tag: "\\x00" };
    const r1 = await PUT(put({ base_url: "https://r.exemplo.com" }));
    expect(r1.status).toBe(409);
    expect((await r1.json()).error.code).toBe("receita_chave_ilegivel");
    const r2 = await TESTAR();
    expect(r2.status).toBe(409);
    expect((await r2.json()).error.code).toBe("receita_chave_ilegivel");
  });
});
