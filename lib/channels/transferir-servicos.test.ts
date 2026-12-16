import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { consolidarPorTelefone, transferirServicos } from "./transferir-servicos";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const ORG = "22222222-2222-4222-8222-222222222222";
const NOVO = "44444444-4444-4444-8444-444444444444";
const A1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const A2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const USER = "11111111-1111-4111-8111-111111111111";

type Linha = { id: string; organization_id: string; phone_number: string | null; archived_at: string | null };

function fake(linhas: Linha[], rpcImpl?: (args: Record<string, string>) => { data: unknown; error: unknown }) {
  const rpc = vi.fn(async (_nome: string, args: Record<string, string>) =>
    rpcImpl ? rpcImpl(args) : { data: { conversations: 2 }, error: null },
  );
  const consultas: string[] = [];
  const from = vi.fn((tabela: string) => {
    consultas.push(tabela);
    let rows = linhas.slice();
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (c: keyof Linha, v: string) => ((rows = rows.filter((r) => r[c] === v)), q);
    q.neq = (c: keyof Linha, v: string) => ((rows = rows.filter((r) => r[c] !== v)), q);
    q.not = (c: keyof Linha, _op: string, v: null) => ((rows = rows.filter((r) => r[c] !== v)), q);
    q.order = (c: keyof Linha, o: { ascending: boolean }) => {
      rows.sort((a, b) => String(a[c]).localeCompare(String(b[c])) * (o.ascending ? 1 : -1));
      return q;
    };
    q.then = (res: (v: unknown) => void) => res({ data: rows, error: null });
    return q;
  });
  return { admin: { rpc, from } as unknown as SupabaseClient, rpc, from, consultas };
}

beforeEach(() => vi.clearAllMocks());

describe("transferirServicos", () => {
  it("chama a RPC e audita sem telefone", async () => {
    const { admin, rpc } = fake([]);
    const r = await transferirServicos(admin, { orgId: ORG, de: A1, para: NOVO, actorUserId: USER, requestId: "r1" });
    expect(rpc).toHaveBeenCalledWith("fn_transferir_servicos_do_canal", { p_org: ORG, p_de: A1, p_para: NOVO });
    expect(r).toEqual({ ok: true, contagens: { conversations: 2 } });
    const entrada = vi.mocked(audit).mock.calls[0][0];
    expect(entrada.action).toBe("channel.services_transferred");
    expect(entrada.organizationId).toBe(ORG);
    expect(entrada.metadata).toEqual({ de: A1, para: NOVO, contagens: { conversations: 2 } });
  });

  it("audit que falha não transforma transferência feita em ok:false", async () => {
    vi.mocked(audit).mockRejectedValueOnce(new Error("audit fora do ar"));
    const { admin } = fake([]);
    const r = await transferirServicos(admin, { orgId: ORG, de: A1, para: NOVO, actorUserId: USER });
    expect(r).toEqual({ ok: true, contagens: { conversations: 2 } });
  });

  it("erro da RPC vira ok:false e não audita", async () => {
    const { admin } = fake([], () => ({ data: null, error: { code: "PT400", message: "origem_nao_arquivada" } }));
    const r = await transferirServicos(admin, { orgId: ORG, de: A1, para: NOVO, actorUserId: null });
    expect(r).toEqual({ ok: false, motivo: "origem_nao_arquivada" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("não lança quando a RPC explode", async () => {
    const { admin } = fake([], () => {
      throw new Error("rede");
    });
    const r = await transferirServicos(admin, { orgId: ORG, de: A1, para: NOVO, actorUserId: null });
    expect(r.ok).toBe(false);
  });
});

describe("consolidarPorTelefone", () => {
  const base: Linha[] = [
    { id: A2, organization_id: ORG, phone_number: "5516999990000", archived_at: "2026-02-01T00:00:00Z" },
    { id: A1, organization_id: ORG, phone_number: "+55 (16) 99999-0000", archived_at: "2026-01-01T00:00:00Z" },
    { id: "x1", organization_id: ORG, phone_number: "5516888880000", archived_at: "2026-01-01T00:00:00Z" },
    { id: "x2", organization_id: "outra", phone_number: "5516999990000", archived_at: "2026-01-01T00:00:00Z" },
    { id: "x3", organization_id: ORG, phone_number: "5516999990000", archived_at: null },
  ];

  it("casa por dígitos, na ordem da mais antiga, ignorando outra org e não arquivadas", async () => {
    const { admin, rpc } = fake(base);
    const n = await consolidarPorTelefone(admin, { orgId: ORG, novoId: NOVO, telefone: "+55 16 99999-0000", actorUserId: USER });
    expect(n).toBe(2);
    expect(rpc.mock.calls.map((c) => c[1].p_de)).toEqual([A1, A2]);
    expect(rpc.mock.calls.every((c) => c[1].p_para === NOVO && c[1].p_org === ORG)).toBe(true);
  });

  it("telefone vazio devolve 0 sem consultar", async () => {
    const { admin, from } = fake(base);
    expect(await consolidarPorTelefone(admin, { orgId: ORG, novoId: NOVO, telefone: " ", actorUserId: null })).toBe(0);
    expect(from).not.toHaveBeenCalled();
  });

  it("nunca lança: erro de consulta vira 0", async () => {
    const admin = {
      from: () => {
        throw new Error("boom");
      },
    } as unknown as SupabaseClient;
    expect(await consolidarPorTelefone(admin, { orgId: ORG, novoId: NOVO, telefone: "5516999990000", actorUserId: null })).toBe(0);
  });

  it("transferência que falha não conta", async () => {
    const { admin } = fake(base, (a) =>
      a.p_de === A1 ? { data: null, error: { message: "x" } } : { data: {}, error: null },
    );
    expect(await consolidarPorTelefone(admin, { orgId: ORG, novoId: NOVO, telefone: "5516999990000", actorUserId: null })).toBe(1);
  });
});
