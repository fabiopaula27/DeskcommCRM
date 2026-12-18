import { describe, expect, it, vi } from "vitest";

import { avisarTokenInvalido, KIND_META_TOKEN_INVALID, resolverAvisoDeTokenInvalido } from "./token-invalido";

interface Estado {
  sessao: { id: string } | null;
  aberto: { id: string } | null;
  insertErro: { code?: string; message: string } | null;
  inseridos: Record<string, unknown>[];
  filtros: Record<string, unknown[]>;
}

function fakeDb(parcial: Partial<Estado> = {}) {
  const s: Estado = { sessao: { id: "ses-1" }, aberto: null, insertErro: null, inseridos: [], filtros: {}, ...parcial };
  const db = {
    from(tabela: string) {
      const filtros: unknown[] = (s.filtros[tabela] ??= []);
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (c: string, v: unknown) => (filtros.push([c, v]), q),
        is: (c: string, v: unknown) => (filtros.push([c, v]), q),
        limit: () => q,
        maybeSingle: async () => ({
          data: tabela === "channel_sessions" ? s.sessao : s.aberto,
          error: null,
        }),
        insert: async (linha: Record<string, unknown>) => {
          s.inseridos.push(linha);
          return { error: s.insertErro };
        },
      };
      return q;
    },
  };
  return { db: db as never, s };
}

const alvo = { organizationId: "org-1", phoneNumberId: "pn-1" };

describe("avisarTokenInvalido", () => {
  it("abre um aviso com o texto de reconexão, escopado à organização", async () => {
    const { db, s } = fakeDb();
    expect(await avisarTokenInvalido(db, alvo)).toBe("aberto");
    expect(s.inseridos).toHaveLength(1);
    expect(s.inseridos[0]).toMatchObject({
      organization_id: "org-1",
      kind: KIND_META_TOKEN_INVALID,
      ref_kind: "channel_session",
      ref_id: "ses-1",
    });
    expect(String(s.inseridos[0]?.body)).toContain(
      "A conexão com a Meta expirou — reconecte em Conexões › API Oficial (Meta)",
    );
    expect(s.filtros.channel_sessions).toContainEqual(["organization_id", "org-1"]);
    expect(s.filtros.agent_inbox_items).toContainEqual(["organization_id", "org-1"]);
  });

  it("não duplica quando já há um aberto para a sessão", async () => {
    const { db, s } = fakeDb({ aberto: { id: "i-1" } });
    expect(await avisarTokenInvalido(db, alvo)).toBe("ja_aberto");
    expect(s.inseridos).toHaveLength(0);
  });

  it("23505 de corrida vira ja_aberto", async () => {
    const { db } = fakeDb({ insertErro: { code: "23505", message: "dup" } });
    expect(await avisarTokenInvalido(db, alvo)).toBe("ja_aberto");
  });

  it("sem sessão (credencial do ambiente) não abre nada", async () => {
    const { db, s } = fakeDb({ sessao: null });
    expect(await avisarTokenInvalido(db, alvo)).toBe("sem_sessao");
    expect(s.inseridos).toHaveLength(0);
  });

  it("nunca lança: falha do banco vira 'falhou'", async () => {
    const db = { from: () => { throw new Error("boom"); } } as never;
    expect(await avisarTokenInvalido(db, alvo)).toBe("falhou");
    const { db: db2 } = fakeDb({ insertErro: { code: "XX", message: "x" } });
    expect(await avisarTokenInvalido(db2, alvo)).toBe("falhou");
    void vi;
  });
});

describe("resolverAvisoDeTokenInvalido", () => {
  function fakeUpdate(erro: { message: string } | null = null, lanca = false) {
    const chamadas: { valores?: Record<string, unknown>; filtros: unknown[] } = { filtros: [] };
    const db = {
      from(tabela: string) {
        chamadas.filtros.push(["tabela", tabela]);
        const q: Record<string, unknown> = {
          update: (v: Record<string, unknown>) => {
            if (lanca) throw new Error("boom");
            chamadas.valores = v;
            return q;
          },
          eq: (c: string, v: unknown) => (chamadas.filtros.push([c, v]), q),
          then: (res: (x: unknown) => unknown) => Promise.resolve({ error: erro }).then(res),
        };
        return q;
      },
    };
    return { db: db as never, chamadas };
  }

  it("marca resolvido o aviso aberto daquela sessão, filtrando a organização", async () => {
    const { db, chamadas } = fakeUpdate();
    expect(await resolverAvisoDeTokenInvalido(db, { organizationId: "org-1", channelSessionId: "ses-1" })).toBe(true);
    expect(chamadas.valores).toMatchObject({ status: "resolved" });
    expect(typeof chamadas.valores?.resolved_at).toBe("string");
    expect(chamadas.filtros).toEqual(
      expect.arrayContaining([
        ["tabela", "agent_inbox_items"],
        ["organization_id", "org-1"],
        ["kind", KIND_META_TOKEN_INVALID],
        ["ref_id", "ses-1"],
        ["status", "open"],
      ]),
    );
  });

  it("nunca lança: erro do banco ou exceção viram false", async () => {
    expect(await resolverAvisoDeTokenInvalido(fakeUpdate({ message: "x" }).db, { organizationId: "o", channelSessionId: "s" })).toBe(false);
    expect(await resolverAvisoDeTokenInvalido(fakeUpdate(null, true).db, { organizationId: "o", channelSessionId: "s" })).toBe(false);
  });
});
