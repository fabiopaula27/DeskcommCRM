import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { coletarDadosDoPdf } from "@/lib/relatorios/coletar";
import { gerarPdfDoRelatorio } from "@/lib/relatorios/pdf";
import { baixarLogoParaPdf } from "@/lib/propostas/logo-para-pdf";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ isServiceRoleConfigured: () => false }));
vi.mock("@/lib/relatorios/coletar", () => ({ coletarDadosDoPdf: vi.fn(async () => ({})) }));
vi.mock("@/lib/relatorios/pdf", () => ({ gerarPdfDoRelatorio: vi.fn(async () => Buffer.from("%PDF-1.4")) }));
vi.mock("@/lib/propostas/logo-para-pdf", () => ({ baixarLogoParaPdf: vi.fn(async () => null) }));
vi.mock("@/lib/relatorios/envio-real", () => ({
  nomeadorPeloAuth: () => async () => new Map(),
  dadosDaEmpresa: vi.fn(async () => ({
    empresa: "Loja",
    tz: "America/Sao_Paulo",
    moeda: "BRL",
    sistema: "SOLUTCRM",
    marca: { nome: "SOLUTCRM", logoUrl: "https://x/logo.png", logoDarkUrl: "https://x/dark.png" },
  })),
}));

import { GET } from "./route";

const JANELA = "from=2026-11-01T03:00:00.000Z&to=2026-11-03T03:00:00.000Z";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: "22222222-2222-4222-8222-222222222222", name: "Org", role: "manager" },
  } as never);
  const org = { data: { timezone: "America/Sao_Paulo" }, error: null };
  const builder = { select: () => builder, eq: () => builder, maybeSingle: async () => org };
  vi.mocked(createClient).mockResolvedValue({ from: () => builder } as never);
});

describe("GET /api/v1/reports/pdf", () => {
  it("aba desconhecida dá 422", async () => {
    const res = await GET(new NextRequest(`http://x/api/v1/reports/pdf?${JANELA}&abas=xpto`));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("validation_failed");
    expect(coletarDadosDoPdf).not.toHaveBeenCalled();
  });

  it("sem abas gera todas, com o nome novo e a logo escura", async () => {
    const res = await GET(new NextRequest(`http://x/api/v1/reports/pdf?${JANELA}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain("SOLUTCRM_Relatorio_01-11-2026_a_02-11-2026.pdf");
    expect(vi.mocked(coletarDadosDoPdf).mock.calls[0]![4]).toHaveLength(7);
    expect(baixarLogoParaPdf).toHaveBeenCalledWith("https://x/dark.png");
  });

  it("o logo dos documentos da organização vence o da marca", async () => {
    const { dadosDaEmpresa } = await import("@/lib/relatorios/envio-real");
    vi.mocked(dadosDaEmpresa).mockResolvedValueOnce({
      empresa: "Loja",
      tz: "America/Sao_Paulo",
      moeda: "BRL",
      sistema: "SOLUTCRM",
      marca: { nome: "SOLUTCRM", logoUrl: "https://x/logo.png", logoDarkUrl: "https://x/dark.png" } as never,
      logoDocumentos: "https://x/pdf.png",
    });
    await GET(new NextRequest(`http://x/api/v1/reports/pdf?${JANELA}`));
    expect(baixarLogoParaPdf).toHaveBeenCalledWith("https://x/pdf.png");
  });

  it("abas escolhidas chegam à coleta", async () => {
    await GET(new NextRequest(`http://x/api/v1/reports/pdf?${JANELA}&abas=ia,funil`));
    expect(vi.mocked(coletarDadosDoPdf).mock.calls[0]![4]).toEqual(["funil", "ia"]);
  });

  it("logo que falha vira null, não 500", async () => {
    vi.mocked(baixarLogoParaPdf).mockRejectedValueOnce(new Error("fora do ar"));
    const res = await GET(new NextRequest(`http://x/api/v1/reports/pdf?${JANELA}`));
    expect(res.status).toBe(200);
    expect(vi.mocked(gerarPdfDoRelatorio).mock.calls[0]![1].logo).toBeNull();
  });
});
