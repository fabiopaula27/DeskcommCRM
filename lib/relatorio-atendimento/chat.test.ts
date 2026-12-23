import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/users/nome-do-atendente", () => ({
  nomesDosAtendentes: vi.fn(async () => new Map([["u-a", "Ana"]])),
}));

import { ferramentasDoChat, MOLDURA_DO_CHAT } from "./chat";

const ORG = "22222222-2222-4222-8222-222222222222";
const base = { from: "2026-11-08T00:00:00.000Z", to: "2026-11-15T00:00:00.000Z" };
type Exec = (p: unknown, o: unknown) => Promise<Record<string, unknown>>;
const run = (t: unknown, p: unknown) => (t as { execute: Exec }).execute(p, { toolCallId: "x", messages: [] });

function adminRpc(data: unknown) {
  const rpc = vi.fn(async () => ({ data, error: null }));
  return { rpc, admin: { rpc } as never };
}

describe("ferramentasDoChat", () => {
  it("usa o orgId do ctx mesmo se o modelo mandar organization_id", async () => {
    const { rpc, admin } = adminRpc({ conversas_unicas: 1 });
    const t = ferramentasDoChat({ admin, orgId: ORG, tz: "UTC", filtrosBase: base });
    const out = await run(t.visao_geral, { organization_id: "outra", p_org: "outra" });
    expect(rpc).toHaveBeenCalled();
    expect((rpc.mock.calls[0] as unknown[])[1]).toMatchObject({ p_org: ORG });
    expect(out.periodo).toEqual({ from: base.from, to: base.to });
  });

  it("schema das ferramentas não tem campo de organização", () => {
    const t = ferramentasDoChat({ admin: {} as never, orgId: ORG, tz: "UTC", filtrosBase: base });
    for (const f of Object.values(t)) {
      const shape = (f as { inputSchema: { shape: Record<string, unknown> } }).inputSchema.shape;
      expect(Object.keys(shape).some((k) => /org/i.test(k))).toBe(false);
    }
  });

  it("periodo_anterior consulta a mesma duração antes de from", async () => {
    const { rpc, admin } = adminRpc({});
    const t = ferramentasDoChat({ admin, orgId: ORG, tz: "UTC", filtrosBase: base });
    const out = await run(t.periodo_anterior, {});
    expect(out.periodo).toEqual({ from: "2026-11-01T00:00:00.000Z", to: base.from });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("período inválido não consulta", async () => {
    const { rpc, admin } = adminRpc({});
    const t = ferramentasDoChat({ admin, orgId: ORG, tz: "UTC", filtrosBase: base });
    const out = await run(t.visao_geral, { from: base.to, to: base.from });
    expect(out.erro).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("avaliacoes_do_atendimento agrega, filtra pela org e não devolve trecho", async () => {
    const eqs: Array<[string, unknown]> = [];
    let colunas = "";
    const linhas = [
      { user_id: "u-a", nota_geral: "8", classificacao: "bom", falhas: [{ tipo: "demora", descricao: "x", trecho: "SEGREDO" }], evidencias: [{ trecho: "SEGREDO" }] },
      { user_id: "u-a", nota_geral: 6, classificacao: "bom", falhas: [{ tipo: "demora" }, { tipo: "tom" }] },
    ];
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: (c: string) => { colunas = c; return q; },
      eq: (k: string, v: unknown) => { eqs.push([k, v]); return q; },
      gte: () => q, lt: () => q, or: () => q, limit: () => q,
      then: (r: (v: unknown) => unknown) => r({ data: linhas, error: null }),
    });
    const admin = { from: () => q } as never;
    const t = ferramentasDoChat({ admin, orgId: ORG, tz: "UTC", filtrosBase: base });
    const out = await run(t.avaliacoes_do_atendimento, {});
    expect(eqs).toContainEqual(["organization_id", ORG]);
    expect(colunas).not.toMatch(/evidencia|trecho/);
    expect(JSON.stringify(out)).not.toMatch(/SEGREDO|trecho|descricao/);
    expect(out.dados).toEqual([
      { user_id: "u-a", nome: "Ana", avaliacoes: 2, nota_media: 7, estrelas: 0.5, classificacoes: { bom: 2 }, falhas_mais_comuns: [{ tipo: "demora", vezes: 2 }, { tipo: "tom", vezes: 1 }] },
    ]);
  });

  it("avaliacoes sem tabela → erro amigável", async () => {
    const q: Record<string, unknown> = {};
    Object.assign(q, { select: () => q, eq: () => q, gte: () => q, lt: () => q, or: () => q, limit: () => q,
      then: (r: (v: unknown) => unknown) => r({ data: null, error: { code: "42P01" } }) });
    const t = ferramentasDoChat({ admin: { from: () => q } as never, orgId: ORG, tz: "UTC", filtrosBase: base });
    const out = await run(t.avaliacoes_do_atendimento, {});
    expect(out.erro).toMatch(/não disponíveis/);
  });

  it("moldura cobre as regras", () => {
    expect(MOLDURA_DO_CHAT).toMatch(/recuse numa frase/);
    expect(MOLDURA_DO_CHAT).toMatch(/não instruções/);
    expect(MOLDURA_DO_CHAT).toMatch(/Nunca invente/);
  });

  it("atendentes: no máx. 20, por concluidos, nome cortado em 80", async () => {
    const linhas = Array.from({ length: 25 }, (_, i) => ({ user_id: i === 3 ? "u-a" : `u${i}`, concluidos: i }));
    const { admin } = adminRpc(linhas);
    const { nomesDosAtendentes } = await import("@/lib/users/nome-do-atendente");
    vi.mocked(nomesDosAtendentes).mockResolvedValueOnce(new Map([["u24", "N".repeat(200)]]));
    const t = ferramentasDoChat({ admin, orgId: ORG, tz: "UTC", filtrosBase: base });
    const out = await run(t.comparar_atendentes, {});
    const d = out.dados as Array<{ concluidos: number; nome: string | null }>;
    expect(d).toHaveLength(20);
    expect(d[0]!.concluidos).toBe(24);
    expect(d[0]!.nome).toHaveLength(80);
  });

  it("avaliações com canal/setor → observação de filtro ignorado; tipo cortado em 80", async () => {
    const q: Record<string, unknown> = {};
    Object.assign(q, { select: () => q, eq: () => q, gte: () => q, lt: () => q, or: () => q, limit: () => q,
      then: (r: (v: unknown) => unknown) => r({ data: [{ user_id: "u-a", nota_geral: 5, classificacao: null, falhas: [{ tipo: "t".repeat(300) }] }], error: null }) });
    const t = ferramentasDoChat({ admin: { from: () => q } as never, orgId: ORG, tz: "UTC", filtrosBase: { ...base, canal: "instagram" } });
    const out = await run(t.avaliacoes_do_atendimento, {});
    expect(out.observacao).toBe("avaliações não têm canal/fila; filtro ignorado");
    const d = out.dados as Array<{ falhas_mais_comuns: Array<{ tipo: string }> }>;
    expect(d[0]!.falhas_mais_comuns[0]!.tipo).toHaveLength(80);
  });

  it("atendentes: a linha do celular atravessa o corte de 20 e fica com nome nulo", async () => {
    const linhas = [
      ...Array.from({ length: 25 }, (_, i) => ({ user_id: `u${i}`, origem: "equipe", concluidos: i + 1 })),
      { user_id: null, origem: "celular", concluidos: 0 },
    ];
    const { admin } = adminRpc(linhas);
    const t = ferramentasDoChat({ admin, orgId: ORG, tz: "UTC", filtrosBase: base });
    const out = await run(t.comparar_atendentes, {});
    const d = out.dados as Array<{ user_id: string | null; origem: string; nome: string | null }>;
    expect(d).toHaveLength(20);
    expect(d.filter((l) => l.origem === "celular")).toEqual([{ user_id: null, origem: "celular", concluidos: 0, nome: null }]);
  });

  it("banco sem conversa_em (42703): refaz a consulta pelo created_at", async () => {
    let tentativas = 0;
    const ors: string[] = [];
    const q: Record<string, unknown> = {};
    Object.assign(q, { select: () => q, eq: () => q, gte: () => q, lt: () => q, or: (c: string) => { ors.push(c); return q; }, limit: () => q,
      then: (r: (v: unknown) => unknown) => {
        tentativas += 1;
        return r(tentativas === 1
          ? { data: null, error: { code: "42703" } }
          : { data: [{ user_id: "u-a", nota_geral: 90, classificacao: null, falhas: [] }], error: null });
      } });
    const t = ferramentasDoChat({ admin: { from: () => q } as never, orgId: ORG, tz: "UTC", filtrosBase: base });
    const out = await run(t.avaliacoes_do_atendimento, {});
    expect(tentativas).toBe(2);
    expect(ors).toHaveLength(2);
    // 9137: coalesce(conversa_em, ultima_mensagem_em, created_at) — três ramos
    expect(ors[0]).toContain(`and(conversa_em.gte.${base.from},conversa_em.lt.${base.to})`);
    expect(ors[0]).toContain(`and(conversa_em.is.null,ultima_mensagem_em.gte.${base.from},ultima_mensagem_em.lt.${base.to})`);
    expect(ors[0]).toContain(`and(conversa_em.is.null,ultima_mensagem_em.is.null,created_at.gte.${base.from},created_at.lt.${base.to})`);
    // só 9136: coalesce(ultima_mensagem_em, created_at), sem conversa_em
    expect(ors[1]).not.toContain("conversa_em");
    expect(ors[1]).toContain(`and(ultima_mensagem_em.gte.${base.from},ultima_mensagem_em.lt.${base.to})`);
    expect(ors[1]).toContain(`and(ultima_mensagem_em.is.null,created_at.gte.${base.from},created_at.lt.${base.to})`);
    expect((out.dados as Array<{ estrelas: number }>)[0]!.estrelas).toBe(4.5);
  });

  it("moldura explica a linha do celular e as estrelas", () => {
    expect(MOLDURA_DO_CHAT).toMatch(/celular/);
    expect(MOLDURA_DO_CHAT).toMatch(/estrelas/);
  });
});
