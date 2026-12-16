import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  createClient: vi.fn(),
  audit: vi.fn(),
  requireSupportWrite: vi.fn(),
  resolverItensDaProposta: vi.fn(),
}));

vi.mock("@/lib/propostas/porta", () => ({ sePropostasDesligadas: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.requireSupportWrite }));
vi.mock("@/lib/propostas/aviso-de-revisao", () => ({ resolverAvisoDeRevisaoSeProntaOuEncerrada: vi.fn() }));
vi.mock("@/lib/propostas/itens", () => ({ resolverItensDaProposta: mocks.resolverItensDaProposta }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "44444444-4444-4444-8444-444444444444";
const CONTACT_ID = "77777777-7777-4777-8777-777777777777";

type Linha = Record<string, unknown>;

function montarMundo(opts: { status?: string; contrato?: Linha | null; extra?: Linha } = {}) {
  const proposta: Linha = {
    id: PROPOSAL_ID,
    organization_id: ORG_ID,
    contact_id: CONTACT_ID,
    revision: 1,
    status: opts.status ?? "rascunho",
    moeda: "BRL",
    tipo_documento: "proposta",
    contrato: opts.contrato ?? null,
    ...opts.extra,
  };
  const tabelas: Record<string, Linha[]> = {
    crm_proposals: [proposta],
    contacts: [{ id: CONTACT_ID, organization_id: ORG_ID, name: "Maria Cliente", display_name: null, phone_number: "5511999990000", email: "maria@ex.com" }],
    organizations: [{ id: ORG_ID, legal_name: "Acme Ltda", display_name: "Acme", cnpj: "12.345.678/0001-90" }],
    crm_proposal_items: [],
  };
  const filtrosLidos: Array<{ tabela: string; filtros: Linha }> = [];
  let atualizacao: Linha | null = null;
  mocks.createClient.mockResolvedValue({
    from(tabela: string) {
      const filtros: Linha = {};
      let op: "select" | "update" | "delete" | "insert" = "select";
      let valores: Linha = {};
      const executar = async () => {
        filtrosLidos.push({ tabela, filtros: { ...filtros } });
        const linhas = (tabelas[tabela] ?? []).filter((l) => Object.entries(filtros).every(([k, v]) => l[k] === v));
        if (op === "update") {
          if (linhas.length === 0) return { data: null, error: null };
          atualizacao = valores;
          Object.assign(linhas[0]!, valores);
        }
        if (op === "delete" || op === "insert") return { data: null, error: null };
        return { data: linhas[0] ? { ...linhas[0] } : null, error: null };
      };
      const q = {
        select: () => q,
        update: (v: Linha) => { op = "update"; valores = v; return q; },
        delete: () => { op = "delete"; return q; },
        insert: () => { op = "insert"; return q; },
        eq: (k: string, v: unknown) => { filtros[k] = v; return q; },
        maybeSingle: executar,
        single: executar,
        then: <T>(r: (x: Awaited<ReturnType<typeof executar>>) => T) => executar().then(r),
      };
      return q;
    },
  });
  return {
    proposta,
    filtrosLidos,
    get atualizacao() { return atualizacao; },
    async PATCH(corpo: unknown) {
      const { PATCH } = await import("./route");
      return PATCH(new NextRequest(`http://localhost/api/v1/proposals/${PROPOSAL_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }), { params: Promise.resolve({ id: PROPOSAL_ID }) });
    },
  };
}

const parcela = { vencimento: "2026-02-02", valor_cents: 500, forma: "pix", observacao: null };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireRole.mockResolvedValue({ ok: true, user: { id: USER_ID, idioma: "pt-BR" }, org: { orgId: ORG_ID } });
  mocks.requireSupportWrite.mockResolvedValue(null);
  mocks.audit.mockResolvedValue(undefined);
  mocks.resolverItensDaProposta.mockResolvedValue({ ok: true, itens: [], totalCents: 0, pricingStatus: "manual" });
});

describe("PATCH /api/v1/proposals/[id] — campos novos", () => {
  it("grava parcelas e lista os campos alterados no audit", async () => {
    const mundo = montarMundo();
    const res = await mundo.PATCH({ revision: 1, itens: [], parcelas: [parcela], visual_slug: "minimalista" });
    expect(res.status).toBe(200);
    expect(mundo.atualizacao).toMatchObject({ parcelas: [parcela], visual_slug: "minimalista" });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "proposal.edited",
      metadata: expect.objectContaining({ campos: expect.arrayContaining(["parcelas", "visual_slug"]) }),
    }));
  });

  it("auditoria lista só o que mudou frente à linha gravada", async () => {
    const mundo = montarMundo({
      extra: { visual_slug: "minimalista", parcelas: [parcela], titulo: "Igual", contrato: { b: 1, a: { y: 2, x: 1 } } },
    });
    const res = await mundo.PATCH({
      revision: 1,
      itens: [],
      titulo: "Igual",
      visual_slug: "minimalista",
      parcelas: [{ ...parcela, valor_cents: 900 }],
      tipo_documento: "proposta",
    });
    expect(res.status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ metadata: { campos: ["parcelas"] } }));
  });

  it("jsonb igual em outra ordem de chaves não conta como alteração", async () => {
    const mundo = montarMundo({ extra: { secoes: [{ texto: "t", titulo: "T", id: "a" }] } });
    const res = await mundo.PATCH({ revision: 1, itens: [], secoes: [{ id: "a", titulo: "T", texto: "t" }] });
    expect(res.status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ metadata: { campos: [] } }));
  });

  it("61 parcelas: 422 validation_failed", async () => {
    const mundo = montarMundo();
    const res = await mundo.PATCH({ revision: 1, itens: [], parcelas: Array.from({ length: 61 }, () => parcela) });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("validation_failed");
    expect(mundo.atualizacao).toBeNull();
  });

  it("visual_slug aposentado (classico): 422", async () => {
    const mundo = montarMundo();
    const res = await mundo.PATCH({ revision: 1, itens: [], visual_slug: "classico" });
    expect(res.status).toBe(422);
  });

  it("visual_slug desconhecido: 422", async () => {
    const mundo = montarMundo();
    const res = await mundo.PATCH({ revision: 1, itens: [], visual_slug: "xyz" });
    expect(res.status).toBe(422);
  });

  it("secoes null e contrato null são aceitos", async () => {
    const mundo = montarMundo();
    const res = await mundo.PATCH({ revision: 1, itens: [], secoes: null, contrato: null });
    expect(res.status).toBe(200);
    expect(mundo.atualizacao).toMatchObject({ secoes: null, contrato: null });
  });

  it("troca para contrato: preenche o snapshot com contato e organização, filtrando pela org da sessão", async () => {
    const mundo = montarMundo();
    const res = await mundo.PATCH({ revision: 1, itens: [], tipo_documento: "contrato" });
    expect(res.status).toBe(200);
    const contrato = mundo.atualizacao?.contrato as { contratante: Linha; contratado: Linha; inicio: unknown };
    expect(mundo.atualizacao?.tipo_documento).toBe("contrato");
    expect(contrato.contratante).toMatchObject({ nome: "Maria Cliente", telefone: "5511999990000", email: "maria@ex.com", documento: "" });
    expect(contrato.contratado).toMatchObject({ nome: "Acme Ltda", documento: "12.345.678/0001-90", endereco: "" });
    expect(contrato.inicio).toBeNull();
    expect(mundo.filtrosLidos.find((f) => f.tabela === "organizations")?.filtros).toMatchObject({ id: ORG_ID });
    expect(mundo.filtrosLidos.find((f) => f.tabela === "contacts")?.filtros).toMatchObject({ id: CONTACT_ID, organization_id: ORG_ID });
  });

  it("troca para contrato com contrato já gravado: não sobrescreve", async () => {
    const existente = { contratante: { nome: "Já" }, contratado: {}, inicio: null, termino: null };
    const mundo = montarMundo({ contrato: existente });
    const res = await mundo.PATCH({ revision: 1, itens: [], tipo_documento: "contrato" });
    expect(res.status).toBe(200);
    expect(mundo.atualizacao).not.toHaveProperty("contrato");
  });

  it("proposta não-rascunho continua recusada com 409", async () => {
    const mundo = montarMundo({ status: "enviada" });
    const res = await mundo.PATCH({ revision: 1, itens: [], parcelas: [parcela] });
    expect(res.status).toBe(409);
  });
});
