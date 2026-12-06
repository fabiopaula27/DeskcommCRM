import { beforeAll, describe, expect, it } from "vitest";

import { countAs, GOV_AGENT_A, GOV_CONTACT_PROBE, GOV_ORG, seedGov, sql } from "./gov-helpers";

/**
 * Migrations 9113–9115 no `baseline.sql` (o que o self-host aplica).
 *
 * `report_schedules` e `report_send_marks` (9113) são EXCLUSIVAS DO SERVIDOR:
 * RLS ligada, nenhuma policy, `revoke all` de anon/authenticated. Não entram em
 * `TABLES` de rls-isolation pelo mesmo motivo de `automation_rule_contact_claims`:
 * o controle positivo de lá receberia `permission denied` em vez de linhas.
 * O `service_role` precisa do grant próprio do apêndice — a Supabase não concede
 * mais privilégio automático a tabela nova de `public`.
 *
 * `contact_notes` (9115) é apagada pelo gatilho da virada de `is_anonymized`
 * (`trg_apagar_anotacoes_ao_anonimizar`): é a prova por comportamento que as
 * entradas de LGPD dos catálogos citam.
 */
const SERVIDOR = ["public.report_schedules", "public.report_send_marks"] as const;

describe("relatórios agendados: só o servidor passa (9113)", () => {
  beforeAll(() => {
    seedGov();
  });

  it.each(SERVIDOR)("%s: RLS ligada e nenhuma policy", (tabela) => {
    expect(sql(`select relrowsecurity from pg_class where oid = '${tabela}'::regclass`)).toBe("t");
    expect(
      sql(
        `select count(*) from pg_policies where schemaname = 'public' and tablename = '${tabela.slice("public.".length)}'`,
      ),
    ).toBe("0");
  });

  it.each(SERVIDOR)(
    "%s: anon e authenticated sem privilégio; service_role lê e grava",
    (tabela) => {
      expect(
        sql(
          `select bool_and(not has_table_privilege(r, '${tabela}', p))
           from unnest(array['anon','authenticated']) r,
                unnest(array['select','insert','update','delete']) p`,
        ),
      ).toBe("t");
      expect(
        sql(
          `select bool_and(has_table_privilege('service_role', '${tabela}', p))
           from unnest(array['select','insert','update','delete']) p`,
        ),
      ).toBe("t");
    },
  );

  it("authenticated com JWT da PRÓPRIA organização também é recusado", () => {
    sql(
      `insert into public.report_schedules (organization_id) values ('${GOV_ORG}') on conflict do nothing;`,
    );
    for (const tabela of SERVIDOR) {
      expect(() =>
        countAs(
          GOV_AGENT_A,
          `select count(*) from ${tabela} where organization_id = '${GOV_ORG}';`,
        ),
      ).toThrow();
    }
  });
});

describe("anotações do lead somem quando o contato é anonimizado (9115)", () => {
  beforeAll(() => {
    seedGov();
  });

  it("a virada de is_anonymized apaga as anotações do contato, e só as dele", () => {
    const outro = sql(
      `insert into public.contacts (organization_id, name) values ('${GOV_ORG}', 'Vizinho 9115') returning id;`,
    ).split("\n")[0];
    sql(`
      insert into public.contact_notes (organization_id, contact_id, kind, body)
        values ('${GOV_ORG}', '${GOV_CONTACT_PROBE}', 'text', 'Fulana prefere ligação à tarde'),
               ('${GOV_ORG}', '${outro}', 'text', 'nota de outro contato');
    `);
    const doAlvo = `select count(*) from public.contact_notes where contact_id = '${GOV_CONTACT_PROBE}'`;
    const doOutro = `select count(*) from public.contact_notes where contact_id = '${outro}'`;
    // Controle positivo: as anotações existem antes da virada.
    expect(Number(sql(doAlvo))).toBeGreaterThan(0);

    // A FUNÇÃO REAL da cascata (o caminho que a anonimização faz em produção), e não
    // um `update is_anonymized` à mão: o gatilho tem de disparar dentro dela.
    sql(
      `select public.fn_lgpd_cascade_redact_contact('${GOV_ORG}', '${GOV_CONTACT_PROBE}', gen_random_uuid());`,
    );

    expect(sql(doAlvo)).toBe("0");
    expect(sql(doOutro)).toBe("1");
  });
});
