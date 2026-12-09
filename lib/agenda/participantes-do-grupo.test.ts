import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { participantesDoGrupo } from "./participantes-do-grupo";

const ORG = "org-1";
const GRUPO = "g-1";

/** Fake mínimo: registra os filtros de cada consulta e devolve linhas fixas. */
function fake(tabelas: Record<string, unknown[]>) {
  const filtros: Array<{ tabela: string; eq: Record<string, unknown> }> = [];
  const db = {
    from(tabela: string) {
      const reg = { tabela, eq: {} as Record<string, unknown> };
      filtros.push(reg);
      const q: Record<string, unknown> = {};
      for (const m of ["select", "neq", "not", "in"]) q[m] = () => q;
      q.eq = (c: string, v: unknown) => ((reg.eq[c] = v), q);
      q.then = (ok: (v: unknown) => unknown) => ok({ data: tabelas[tabela] ?? [], error: null });
      return q;
    },
  };
  return { db: db as unknown as SupabaseClient, filtros };
}

describe("participantesDoGrupo", () => {
  it("compromisso sem grupo não consulta nada", async () => {
    const { db, filtros } = fake({});
    expect(await participantesDoGrupo(db, ORG, null)).toBeNull();
    expect(filtros).toHaveLength(0);
  });

  it("lista contatos (principal marcado) e ids da equipe, sempre filtrando a organização", async () => {
    const { db, filtros } = fake({
      calendar_appointments: [
        { id: "a1", contact_id: "c1", google_publish_disabled: false },
        { id: "a2", contact_id: "c2", google_publish_disabled: true },
      ],
      calendar_meeting_group_users: [{ user_id: "u1" }],
      contacts: [
        { id: "c1", name: "Ana", display_name: null, phone_number: null },
        { id: "c2", name: "Bia", display_name: null, phone_number: null },
      ],
    });
    const r = await participantesDoGrupo(db, ORG, GRUPO);
    expect(r).toEqual({
      group_id: GRUPO,
      contacts: [
        { id: "c1", name: "Ana", principal: true },
        { id: "c2", name: "Bia", principal: false },
      ],
      team_user_ids: ["u1"],
    });
    expect(filtros).toHaveLength(3);
    for (const f of filtros) expect(f.eq.organization_id).toBe(ORG);
  });
});
