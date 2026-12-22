import { beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mocks: Record<string, any> = vi.hoisted(() => ({
  requireRole: vi.fn(),
  createClient: vi.fn(),
  lerContratanteDoContato: vi.fn(),
}));

vi.mock("@/lib/propostas/porta", () => ({ sePropostasDesligadas: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/propostas/contratante-do-contato", () => ({ lerContratanteDoContato: mocks.lerContratanteDoContato }));
vi.mock("@/lib/i18n/dicionario", () => ({ traduzir: (t: string) => t }));

import { parteVazia } from "@/lib/propostas/estrutura";

import { GET } from "./route";

const ORG = "22222222-2222-4222-8222-222222222222";
const OUTRA = "33333333-3333-4333-8333-333333333333";
const ID = "11111111-1111-4111-8111-111111111111";

function mundo(linha: { organization_id: string; contact_id: string | null }) {
  mocks.requireRole.mockResolvedValue({ ok: true, user: { id: "u1", idioma: "pt-BR" }, org: { orgId: ORG } });
  const supabase = {
    from: vi.fn(() => {
      const filtros = new Map<string, unknown>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cadeia: any = {
        select: () => cadeia,
        eq(c: string, v: unknown) {
          filtros.set(c, v);
          return cadeia;
        },
        maybeSingle: async () => ({
          data: filtros.get("organization_id") === linha.organization_id && filtros.get("id") === ID ? linha : null,
          error: null,
        }),
      };
      return cadeia;
    }),
  };
  mocks.createClient.mockResolvedValue(supabase);
  return GET(new Request(`http://localhost/api/v1/proposals/${ID}/dados-do-contato`) as never, {
    params: Promise.resolve({ id: ID }),
  });
}

beforeEach(() => vi.clearAllMocks());

describe("GET /api/v1/proposals/[id]/dados-do-contato", () => {
  it("200 com a parte puxada do contato da organização da sessão", async () => {
    const puxado = { ...parteVazia(), nome: "ACME LTDA", documento: "12.345.678/0001-90" };
    mocks.lerContratanteDoContato.mockResolvedValue(puxado);
    const res = await mundo({ organization_id: ORG, contact_id: "c1" });
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
    expect(await res.json()).toEqual({ data: { contratante: puxado } });
    expect(mocks.lerContratanteDoContato).toHaveBeenCalledWith(expect.anything(), ORG, "c1");
  });

  it("404 quando a proposta é de outra organização", async () => {
    const res = await mundo({ organization_id: OUTRA, contact_id: "c1" });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
    expect(mocks.lerContratanteDoContato).not.toHaveBeenCalled();
  });

  it("422 sem_contato quando a proposta não tem contato", async () => {
    const res = await mundo({ organization_id: ORG, contact_id: null });
    expect(res.status).toBe(422);
    const corpo = await res.json();
    expect(corpo.error.code).toBe("sem_contato");
    expect(corpo.error.message).toBe("Esta proposta não tem contato vinculado");
  });

  it("404 quando o contato não é encontrado na organização", async () => {
    mocks.lerContratanteDoContato.mockResolvedValue(null);
    const res = await mundo({ organization_id: ORG, contact_id: "forjado" });
    expect(res.status).toBe(404);
  });
});
