/**
 * Dublês compartilhados pelos testes da API do agente do sistema.
 * Um builder encadeável que registra filtros e devolve o que o teste mandar por
 * (tabela, operação). Não é rota: o App Router só serve `route.ts`.
 */
import { vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { fail } from "@/lib/api/wrappers";
import type { AuthUser } from "@/lib/auth/types";

export const ORG_ID = "22222222-2222-4222-8222-222222222222";
export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const AGENT_ID = "55555555-5555-4555-8555-555555555555";
export const PIPE_ID = "66666666-6666-4666-8666-666666666666";

const RANK = { viewer: 1, agent: 2, manager: 3, admin: 4 } as const;
type Papel = keyof typeof RANK;

export function mockPapel(role: Papel) {
  vi.mocked(requireRole).mockImplementation(async (min) => {
    if (RANK[role] < RANK[min as Papel]) {
      return { ok: false, response: fail("forbidden", "Sem permissão.", 403, {}) };
    }
    const user: AuthUser = {
      id: USER_ID,
      email: "a@example.com",
      full_name: null,
      avatar_url: null,
      is_platform_admin: false,
      idioma: "pt-BR" as const,
      organizations: [{ organization_id: ORG_ID, organization_name: "Org", role }],
    };
    return { ok: true, user, org: { orgId: ORG_ID, name: "Org", role } };
  });
}

export type Resp = { data?: unknown; error?: unknown; count?: number | null };
export type Op = {
  table: string;
  op: string;
  payload?: unknown;
  filters: Array<[string, string, unknown]>;
  head?: boolean;
  range?: [number, number];
};

/** `respond(op)` decide a resposta de cada consulta terminada. */
export function makeAdmin(respond: (op: Op) => Resp) {
  const ops: Op[] = [];
  const client = {
    from(table: string) {
      const op: Op = { table, op: "select", filters: [] };
      ops.push(op);
      const done = () => Promise.resolve({ data: null, error: null, count: null, ...respond(op) });
      const b: Record<string, unknown> = {};
      for (const f of ["eq", "in", "gte", "not", "like", "is", "or"]) {
        b[f] = (col: string, ...rest: unknown[]) => {
          op.filters.push([f, col, rest.length === 1 ? rest[0] : rest]);
          return b;
        };
      }
      b.select = (_c?: string, o?: { head?: boolean }) => ((op.head = o?.head === true), b);
      b.range = (a: number, z: number) => ((op.range = [a, z]), b);
      b.order = () => b;
      b.limit = () => b;
      b.insert = (p: unknown) => ((op.op = "insert"), (op.payload = p), b);
      b.update = (p: unknown) => ((op.op = "update"), (op.payload = p), b);
      b.delete = () => ((op.op = "delete"), b);
      b.single = done;
      b.maybeSingle = done;
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => done().then(res, rej);
      return b;
    },
  };
  return { client, ops };
}
