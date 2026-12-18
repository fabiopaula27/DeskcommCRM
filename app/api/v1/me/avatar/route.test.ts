// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const BASE = "https://proj.supabase.co";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const PREFIXO = `usuarios/${USER_ID}/avatar/`;
const ANTERIOR = `${PREFIXO}44444444-4444-4444-8444-444444444444.jpg`;
const URL_ANTERIOR = `${BASE}/storage/v1/object/public/brand-logos/${ANTERIOR}`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

function cenario(user: { id: string; user_metadata: Record<string, unknown> } | null) {
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user }, error: user ? null : { message: "x" } }) },
  } as never);
  const atualizacoes: Array<{ id: string; attrs: Record<string, unknown> }> = [];
  const uploads: string[] = [];
  const removidos: string[] = [];
  vi.mocked(createAdminClient).mockReturnValue({
    auth: {
      admin: {
        updateUserById: async (id: string, attrs: Record<string, unknown>) => {
          atualizacoes.push({ id, attrs });
          return { data: { user: {} }, error: null };
        },
      },
    },
    storage: {
      from: () => ({
        upload: async (p: string) => {
          uploads.push(p);
          return { error: null };
        },
        remove: async (ps: string[]) => {
          removidos.push(...ps);
          return { error: null };
        },
      }),
    },
  } as never);
  return { atualizacoes, uploads, removidos };
}

function post(conteudo: BlobPart | null): NextRequest {
  const f = new FormData();
  if (conteudo !== null) f.append("arquivo", new File([conteudo], "foto.png", { type: "image/png" }));
  return new NextRequest("http://localhost/api/v1/me/avatar", { method: "POST", body: f });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", BASE);
});

describe("POST /api/v1/me/avatar", () => {
  it("grava em usuarios/<userId>/avatar/, preserva user_metadata e apaga a anterior", async () => {
    const { POST } = await import("./route");
    const e = cenario({ id: USER_ID, user_metadata: { full_name: "Ana", idioma: "es", avatar_url: URL_ANTERIOR } });
    const res = await POST(post(PNG));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.url).toContain(`brand-logos/${PREFIXO}`);
    expect(e.uploads[0]).toMatch(new RegExp(`^${PREFIXO}[0-9a-f-]{36}\\.png$`));
    expect(e.atualizacoes).toEqual([
      { id: USER_ID, attrs: { user_metadata: { full_name: "Ana", idioma: "es", avatar_url: data.url } } },
    ]);
    expect(e.removidos).toEqual([ANTERIOR]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "user.avatar_updated",
        actorUserId: USER_ID,
        resourceId: USER_ID,
        metadata: { removido: false },
      }),
    );
  });

  it("a foto é por usuário: o caminho não leva organização nenhuma", async () => {
    const { POST } = await import("./route");
    const e = cenario({ id: USER_ID, user_metadata: {} });
    await POST(post(PNG));
    expect(e.uploads[0]!.startsWith(`usuarios/${USER_ID}/avatar/`)).toBe(true);
    expect(e.uploads[0]).not.toContain("org/");
  });

  it("SVG renomeado dá 422", async () => {
    const { POST } = await import("./route");
    const e = cenario({ id: USER_ID, user_metadata: {} });
    expect((await POST(post("<svg></svg>"))).status).toBe(422);
    expect(e.uploads).toEqual([]);
  });

  it("sem sessão dá 401", async () => {
    const { POST } = await import("./route");
    cenario(null);
    expect((await POST(post(PNG))).status).toBe(401);
  });

  it("avatar anterior colado à mão (outro domínio) não é apagado", async () => {
    const { POST } = await import("./route");
    const e = cenario({ id: USER_ID, user_metadata: { avatar_url: "https://gravatar.com/a.png" } });
    expect((await POST(post(PNG))).status).toBe(200);
    expect(e.removidos).toEqual([]);
  });

  it("avatar anterior de OUTRO usuário no mesmo bucket não é apagado", async () => {
    const { POST } = await import("./route");
    const e = cenario({
      id: USER_ID,
      user_metadata: { avatar_url: URL_ANTERIOR.replace(USER_ID, "99999999-9999-4999-8999-999999999999") },
    });
    await POST(post(PNG));
    expect(e.removidos).toEqual([]);
  });
});

describe("DELETE /api/v1/me/avatar", () => {
  it("grava null e remove o anterior", async () => {
    const { DELETE } = await import("./route");
    const e = cenario({ id: USER_ID, user_metadata: { full_name: "Ana", avatar_url: URL_ANTERIOR } });
    const res = await DELETE(new NextRequest("http://localhost/api/v1/me/avatar", { method: "DELETE" }));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ url: null });
    expect(e.atualizacoes[0]!.attrs).toEqual({ user_metadata: { full_name: "Ana", avatar_url: null } });
    expect(e.removidos).toEqual([ANTERIOR]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "user.avatar_updated", metadata: { removido: true } }));
  });
});
