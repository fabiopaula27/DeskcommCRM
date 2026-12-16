/**
 * GET de status: o disparo da consolidação por telefone (número principal) só
 * acontece quando o telefone ACABOU de ser gravado. O GET roda a cada poucos
 * segundos — com o telefone já igual, nada pode ser chamado.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { loadAuthUser, orgAtivaSemPortao } from "@/lib/auth/server";
import { consolidarPorTelefone } from "@/lib/channels/transferir-servicos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getWahaClient } from "@/lib/waha/client";
import { GET } from "./route";

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  orgAtivaSemPortao: vi.fn(),
  mfaEmDivida: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/waha/client", () => ({ getWahaClient: vi.fn(), wahaFriendlyError: (m: string) => m }));
vi.mock("@/lib/channels/transferir-servicos", () => ({ consolidarPorTelefone: vi.fn(async () => 1) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const CANAL = "44444444-4444-4444-8444-444444444444";

function preparar(gravado: string | null, aoVivo: string | null, updateError: { code: string; message: string } | null = null) {
  const user = {
    id: USER,
    email: "a@b.c",
    idioma: "pt-BR" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: "admin" }],
  };
  vi.mocked(loadAuthUser).mockResolvedValue(user as never);
  vi.mocked(orgAtivaSemPortao).mockResolvedValue({ orgId: ORG, name: "Org", role: "admin", org_status: "active" } as never);
  const sessao = {
    id: CANAL,
    provider: "waha",
    waha_session_name: "org_x",
    display_name: "C",
    phone_number: gravado,
    status: "WORKING",
  };
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.maybeSingle = async () => ({ data: sessao, error: null });
  chain.update = () => ({ eq: () => ({ eq: async () => ({ error: updateError }) }) });
  vi.mocked(createClient).mockResolvedValue({ from: () => chain } as never);
  vi.mocked(createAdminClient).mockReturnValue({} as never);
  vi.mocked(getWahaClient).mockReturnValue({
    getVerifiedSession: async () => ({ status: "WORKING", me: aoVivo ? { id: `${aoVivo}@c.us` } : undefined }),
  } as never);
}

const chamar = () =>
  GET(new NextRequest(`http://localhost/api/v1/channel-sessions/${CANAL}`), { params: Promise.resolve({ id: CANAL }) });

beforeEach(() => vi.clearAllMocks());

describe("GET channel-sessions/[id] — consolidação por telefone", () => {
  it("telefone gravado agora (antes vazio) dispara a consolidação", async () => {
    preparar(null, "5516999990000");
    const res = await chamar();
    expect(res.status).toBe(200);
    expect(consolidarPorTelefone).toHaveBeenCalledWith(expect.anything(), {
      orgId: ORG,
      novoId: CANAL,
      telefone: "5516999990000",
      actorUserId: USER,
    });
  });

  it("telefone já igual não chama a consolidação", async () => {
    preparar("5516999990000", "5516999990000");
    expect((await chamar()).status).toBe(200);
    expect(consolidarPorTelefone).not.toHaveBeenCalled();
  });

  it("mesmo telefone com formatação diferente não chama", async () => {
    preparar("+55 (16) 99999-0000", "5516999990000");
    await chamar();
    expect(consolidarPorTelefone).not.toHaveBeenCalled();
  });

  it("conflito de número (23505) não chama", async () => {
    preparar(null, "5516999990000", { code: "23505", message: "dup" });
    await chamar();
    expect(consolidarPorTelefone).not.toHaveBeenCalled();
  });
});
