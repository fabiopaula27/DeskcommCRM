import { describe, expect, it } from "vitest";
import { lerConvidadosDoGrupo } from "./grupo";

function mock(tabelas: Record<string, unknown[]>, filtros: Record<string, string[]>) {
  const from = (t: string) => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (c: string, v: unknown) => {
      (filtros[t] ??= []).push(`${c}=${String(v)}`);
      return q;
    };
    q.in = () => q;
    q.maybeSingle = async () => ({ data: tabelas[t]?.[0] ?? null });
    q.then = (res: (v: unknown) => unknown) => res({ data: tabelas[t] ?? [] });
    return q;
  };
  const auth = {
    admin: {
      getUserById: async (id: string) => ({
        data: { user: { id, email: `${id}@eq.com`, user_metadata: { full_name: "Atendente" } } },
      }),
    },
  };
  return { from, auth } as never;
}

describe("lerConvidadosDoGrupo", () => {
  it("filtra organization_id e exclui a principal", async () => {
    const filtros: Record<string, string[]> = {};
    const db = mock(
      {
        calendar_meeting_groups: [{ primary_appointment_id: "p" }],
        calendar_appointments: [
          { id: "p", contact_id: "c0" },
          { id: "e", contact_id: "c1" },
        ],
        contacts: [{ email: "c1@x.com", name: "Um", display_name: null, is_anonymized: false }],
        calendar_meeting_group_users: [{ user_id: "u1" }],
      },
      filtros,
    );
    const r = await lerConvidadosDoGrupo(db, "org1", "g1");
    expect(r.map((x) => x.email)).toEqual(["c1@x.com", "u1@eq.com"]);
    for (const t of ["calendar_meeting_groups", "calendar_appointments", "contacts", "calendar_meeting_group_users"])
      expect(filtros[t]).toContain("organization_id=org1");
  });

  it("erro de leitura propaga (nunca devolve lista parcial)", async () => {
    const db = {
      from: () => {
        const q: Record<string, unknown> = {};
        q.select = () => q;
        q.eq = () => q;
        q.maybeSingle = async () => ({ data: null, error: { message: "boom" } });
        return q;
      },
    } as never;
    await expect(lerConvidadosDoGrupo(db, "org1", "g1")).rejects.toThrow(/grupo/);
  });

  it("linha extra cancelada não convida o contato", async () => {
    const filtros: Record<string, string[]> = {};
    const db = mock(
      {
        calendar_meeting_groups: [{ primary_appointment_id: "p" }],
        calendar_appointments: [{ id: "e", contact_id: "c1", status: "cancelled" }],
        contacts: [],
        calendar_meeting_group_users: [],
      },
      filtros,
    );
    expect(await lerConvidadosDoGrupo(db, "org1", "g1")).toEqual([]);
  });
});
