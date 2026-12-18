// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const BASE = "https://proj.supabase.co";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const PREFIXO = `org/${ORG_ID}/documentos/`;
const ANTERIOR = `${PREFIXO}44444444-4444-4444-8444-444444444444.png`;
const URL_ANTERIOR = `${BASE}/storage/v1/object/public/brand-logos/${ANTERIOR}`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

/**
 * `leituras`: o que cada `maybeSingle` sucessivo devolve (o último se repete).
 * O UPDATE só casa quando o `updated_at` filtrado é o da linha ATUAL — que é a
 * da última leitura; `conflitos` força N UPDATEs seguidos a casar 0 linhas.
 */
function espiao(settings: Record<string, unknown> | null, opts: { leituras?: Array<Record<string, unknown>>; conflitos?: number } = {}) {
  const leituras = opts.leituras ?? [settings ?? {}];
  let conflitos = opts.conflitos ?? 0;
  let nLeitura = 0;
  let versaoAtual = "";
  const updates: Array<{ valores: Record<string, unknown>; id: unknown; updatedAt: unknown }> = [];
  const uploads: string[] = [];
  const removidos: string[] = [];
  const ordem: string[] = [];
  const client = {
    from: (tabela: string) => {
      expect(tabela).toBe("organizations");
      let pendente: Record<string, unknown> | null = null;
      const filtros: Record<string, unknown> = {};
      const b = {
        select: () => b,
        update: (v: Record<string, unknown>) => {
          pendente = v;
          return b;
        },
        eq: (col: string, val: unknown) => {
          filtros[col] = val;
          return b;
        },
        maybeSingle: async () => {
          ordem.push("read");
          const s = leituras[Math.min(nLeitura, leituras.length - 1)];
          nLeitura++;
          versaoAtual = `2026-12-18T10:00:0${nLeitura}.000000+00:00`;
          return { data: { settings: s, updated_at: versaoAtual }, error: null };
        },
        then: (r: (v: unknown) => unknown) => {
          ordem.push("update");
          updates.push({ valores: pendente!, id: filtros.id, updatedAt: filtros.updated_at });
          const casa = filtros.updated_at === versaoAtual && conflitos-- <= 0;
          return r({ data: casa ? [{ id: ORG_ID }] : [], error: null });
        },
      };
      return b;
    },
    storage: {
      from: () => ({
        upload: async (p: string) => {
          ordem.push("upload");
          uploads.push(p);
          return { error: null };
        },
        remove: async (ps: string[]) => {
          removidos.push(...ps);
          return { error: null };
        },
      }),
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(client as never);
  return { updates, uploads, removidos, ordem };
}

function post(conteudo: BlobPart | null): NextRequest {
  const f = new FormData();
  if (conteudo !== null) f.append("arquivo", new File([conteudo], "logo.png", { type: "image/png" }));
  return new NextRequest("http://localhost/api/v1/organizacao/logo", { method: "POST", body: f });
}

function del(): NextRequest {
  return new NextRequest("http://localhost/api/v1/organizacao/logo", { method: "DELETE" });
}

function comPapel(role: "viewer" | "agent" | "admin") {
  if (role === "admin") {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: USER_ID } as never,
      org: { orgId: ORG_ID, name: "Org", role: "admin" } as never,
    });
  } else {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Sem permissão.", 403),
    });
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", BASE);
  comPapel("admin");
});

describe("POST /api/v1/organizacao/logo", () => {
  it("PNG válido grava a URL em documentos.logo_url, preservando o resto, e apaga a anterior", async () => {
    const { POST } = await import("./route");
    const e = espiao({ branding: { nome: "X" }, documentos: { rodape: "r", logo_url: URL_ANTERIOR } });
    const res = await POST(post(PNG));
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
    const { data } = await res.json();
    expect(data.url).toContain(`brand-logos/${PREFIXO}`);
    expect(e.uploads[0]).toMatch(new RegExp(`^${PREFIXO}[0-9a-f-]{36}\\.png$`));
    expect(e.updates).toHaveLength(1);
    expect(e.updates[0]!.id).toBe(ORG_ID);
    expect(e.updates[0]!.valores).toEqual({
      settings: { branding: { nome: "X" }, documentos: { rodape: "r", logo_url: data.url } },
    });
    expect(e.removidos).toEqual([ANTERIOR]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "organization.documents_logo_updated",
        organizationId: ORG_ID,
        resourceId: ORG_ID,
        metadata: { removido: false },
      }),
    );
  });

  it.each([
    ["SVG", '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'],
    ["HTML", "<html><body>oi</body></html>"],
  ])("%s com nome .png dá 422 e não sobe nada", async (_n, conteudo) => {
    const { POST } = await import("./route");
    const e = espiao({});
    const res = await POST(post(conteudo));
    expect(res.status).toBe(422);
    expect(e.uploads).toEqual([]);
  });

  it("600 KB dá 422", async () => {
    const { POST } = await import("./route");
    espiao({});
    const grande = new Uint8Array(600 * 1024);
    grande.set(PNG);
    expect((await POST(post(grande))).status).toBe(422);
  });

  it("sem arquivo dá 422", async () => {
    const { POST } = await import("./route");
    espiao({});
    expect((await POST(post(null))).status).toBe(422);
  });

  it.each(["viewer", "agent"] as const)("%s recebe 403", async (role) => {
    const { POST } = await import("./route");
    const e = espiao({});
    comPapel(role);
    expect((await POST(post(PNG))).status).toBe(403);
    expect(e.uploads).toEqual([]);
    expect(requireRole).toHaveBeenCalledWith("admin", expect.anything());
  });

  it("URL anterior de outro domínio não é apagada", async () => {
    const { POST } = await import("./route");
    const e = espiao({ documentos: { logo_url: `https://cdn.outro.com/storage/v1/object/public/brand-logos/${ANTERIOR}` } });
    expect((await POST(post(PNG))).status).toBe(200);
    expect(e.removidos).toEqual([]);
  });
});

describe("POST /api/v1/organizacao/logo — concorrência", () => {
  it("lê settings só depois do upload, e filtra o UPDATE por id e updated_at", async () => {
    const { POST } = await import("./route");
    const e = espiao({ documentos: {} });
    await POST(post(PNG));
    expect(e.ordem.slice(0, 3)).toEqual(["upload", "read", "update"]);
    expect(e.updates[0]!.updatedAt).toBe("2026-12-18T10:00:01.000000+00:00");
  });

  it("settings mudou entre leitura e escrita: relê e o objeto gravado tem a chave nova", async () => {
    const { POST } = await import("./route");
    const e = espiao(null, {
      leituras: [{ documentos: { rodape: "r" } }, { documentos: { rodape: "r" }, chave_nova: 1 }],
      conflitos: 1,
    });
    const res = await POST(post(PNG));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(e.updates).toHaveLength(2);
    expect(e.updates[1]!.valores).toEqual({
      settings: { documentos: { rodape: "r", logo_url: data.url }, chave_nova: 1 },
    });
  });

  it("3 conflitos seguidos dão 409 e removem o arquivo recém-subido", async () => {
    const { POST } = await import("./route");
    const e = espiao({}, { conflitos: 3 });
    const res = await POST(post(PNG));
    expect(res.status).toBe(409);
    expect(e.updates).toHaveLength(3);
    expect(e.removidos).toEqual([e.uploads[0]]);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/v1/organizacao/logo", () => {
  it("grava null e remove o arquivo anterior do prefixo", async () => {
    const { DELETE } = await import("./route");
    const e = espiao({ documentos: { rodape: "r", logo_url: URL_ANTERIOR } });
    const res = await DELETE(del());
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ url: null });
    expect(e.updates[0]!.valores).toEqual({ settings: { documentos: { rodape: "r", logo_url: null } } });
    expect(e.removidos).toEqual([ANTERIOR]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "organization.documents_logo_updated", metadata: { removido: true } }),
    );
  });

  it("logo de OUTRA organização gravado não é apagado", async () => {
    const { DELETE } = await import("./route");
    const outra = URL_ANTERIOR.replace(ORG_ID, "99999999-9999-4999-8999-999999999999");
    const e = espiao({ documentos: { logo_url: outra } });
    expect((await DELETE(del())).status).toBe(200);
    expect(e.removidos).toEqual([]);
  });
});

describe("?alvo=pdf — logo exclusivo dos documentos", () => {
  const PREFIXO_PDF = `org/${ORG_ID}/documentos-pdf/`;
  const ANTERIOR_PDF = `${PREFIXO_PDF}55555555-5555-4555-8555-555555555555.png`;
  const URL_ANTERIOR_PDF = `${BASE}/storage/v1/object/public/brand-logos/${ANTERIOR_PDF}`;

  function postPdf(): NextRequest {
    const f = new FormData();
    f.append("arquivo", new File([PNG], "logo.png", { type: "image/png" }));
    return new NextRequest("http://localhost/api/v1/organizacao/logo?alvo=pdf", { method: "POST", body: f });
  }

  it("POST grava em documentos.logo_pdf_url, sem tocar o logo da empresa, e apaga só o anterior do PDF", async () => {
    const { POST } = await import("./route");
    const e = espiao({ documentos: { logo_url: URL_ANTERIOR, logo_pdf_url: URL_ANTERIOR_PDF } });
    const res = await POST(postPdf());
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(e.uploads[0]).toMatch(new RegExp(`^${PREFIXO_PDF}[0-9a-f-]{36}\\.png$`));
    expect(e.updates[0]!.valores).toEqual({
      settings: { documentos: { logo_url: URL_ANTERIOR, logo_pdf_url: data.url } },
    });
    expect(e.removidos).toEqual([ANTERIOR_PDF]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ metadata: { removido: false, alvo: "pdf" } }));
  });

  it("DELETE zera só o logo do PDF", async () => {
    const { DELETE } = await import("./route");
    const e = espiao({ documentos: { logo_url: URL_ANTERIOR, logo_pdf_url: URL_ANTERIOR_PDF } });
    const res = await DELETE(new NextRequest("http://localhost/api/v1/organizacao/logo?alvo=pdf", { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect(e.updates[0]!.valores).toEqual({ settings: { documentos: { logo_url: URL_ANTERIOR, logo_pdf_url: null } } });
    expect(e.removidos).toEqual([ANTERIOR_PDF]);
  });

  it("alvo desconhecido dá 422 e não grava", async () => {
    const { DELETE } = await import("./route");
    const e = espiao({ documentos: {} });
    const res = await DELETE(new NextRequest("http://localhost/api/v1/organizacao/logo?alvo=xyz", { method: "DELETE" }));
    expect(res.status).toBe(422);
    expect(e.updates).toEqual([]);
  });
});
