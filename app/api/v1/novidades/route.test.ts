import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const U1 = "11111111-1111-4111-8111-111111111111";
const N1 = "22222222-2222-4222-8222-222222222222";
const N2 = "33333333-3333-4333-8333-333333333333";

const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  noticias: [] as Array<Record<string, unknown>>,
  leituras: [] as Array<{ news_id: string }>,
  chamadas: [] as Array<[string, unknown[]]>,
  upsertado: undefined as unknown,
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user }, error: null }) },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const q: Record<string, unknown> = {};
      const reg =
        (nome: string) =>
        (...a: unknown[]) => {
          h.chamadas.push([`${tabela}.${nome}`, a]);
          return q;
        };
      for (const m of ["eq", "not", "or", "order", "limit", "in"]) q[m] = reg(m);
      q.select = (...a: unknown[]) => {
        h.chamadas.push([`${tabela}.select`, a]);
        return q;
      };
      q.upsert = (v: unknown) => {
        h.upsertado = v;
        return Promise.resolve({ error: null });
      };
      q.then = (res: (v: unknown) => unknown) => {
        const filtrada = tabela === "platform_news_reads" ? h.leituras : h.noticias;
        const ids = h.chamadas.find(([n]) => n === "platform_news.in")?.[1][1] as
          string[] | undefined;
        const data =
          tabela === "platform_news" && ids
            ? filtrada.filter((n) => ids.includes(n.id as string))
            : filtrada;
        return res({ data, error: null });
      };
      return q;
    },
  }),
}));

import { GET } from "./route";
import { POST } from "./vistas/route";

const nova = (id: string, tipo = "funcao") => ({
  id,
  tipo,
  titulo: "T",
  resumo: "R",
  itens: [],
  created_at: "2026-12-18T00:00:00+00:00",
});
const get = (qs = "") => GET(new NextRequest(`http://x/api/v1/novidades${qs}`));
const post = (corpo: unknown) =>
  POST(
    new NextRequest("http://x/api/v1/novidades/vistas", {
      method: "POST",
      body: JSON.stringify(corpo),
    }),
  );

beforeEach(() => {
  h.user = { id: U1 };
  h.noticias = [nova(N1), nova(N2, "correcao")];
  h.leituras = [{ news_id: N1 }];
  h.chamadas = [];
  h.upsertado = undefined;
});

describe("GET /novidades", () => {
  it("sem sessão → 401 e nenhuma consulta", async () => {
    h.user = null;
    const res = await get();
    expect(res.status).toBe(401);
    expect(h.chamadas).toHaveLength(0);
  });
  it("marca lida conforme as leituras do usuário e conta não lidas por tipo", async () => {
    const body = await (await get()).json();
    expect(body.data.map((n: { id: string; lida: boolean }) => [n.id, n.lida])).toEqual([
      [N1, true],
      [N2, false],
    ]);
    expect(body.meta.nao_lidas).toEqual({ funcao: 0, correcao: 1 });
    expect(body.meta.has_more).toBe(false);
  });
  it("filtro=nao_lidas exclui as lidas sem pôr os ids lidos na URL", async () => {
    h.leituras = [
      { news_id: N1 },
      ...Array.from({ length: 300 }, (_, i) => ({
        news_id: `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`,
      })),
    ];
    const body = await (await get("?filtro=nao_lidas")).json();
    expect(body.data.map((n: { id: string }) => n.id)).toEqual([N2]);
    expect(h.chamadas.some(([n]) => n === "platform_news.not")).toBe(false);
    const ids = h.chamadas.find(([n]) => n === "platform_news.in")?.[1][1] as string[];
    expect(ids.length).toBeLessThanOrEqual(11);
  });
  it("cursor inválido → 400", async () => {
    expect((await get("?cursor=xxx")).status).toBe(400);
  });
});

describe("POST /novidades/vistas", () => {
  it("sem sessão → 401", async () => {
    h.user = null;
    expect((await post({ todas: true })).status).toBe(401);
  });
  it("id inexistente → 200 com marcadas 0", async () => {
    const res = await post({ ids: [U1] });
    expect(res.status).toBe(200);
    expect((await res.json()).data.marcadas).toBe(0);
  });
  it("id existente grava com o user da sessão", async () => {
    const res = await post({ ids: [N2] });
    expect((await res.json()).data.marcadas).toBe(1);
    expect(h.upsertado).toEqual([{ news_id: N2, user_id: U1 }]);
  });
  it("corpo inválido → 400", async () => {
    expect((await post({ ids: [] })).status).toBe(400);
  });
});
