import { beforeAll, describe, expect, it } from "vitest";

import { countAs, sql } from "./gov-helpers";

/**
 * ISOLAMENTO DE `system_agents` E `system_agent_runs` ENTRE ORGANIZAÇÕES (9127).
 *
 * O agente do sistema guarda instruções livres da organização e o histórico do
 * que fez com cada lead. Um usuário da organização A não pode ver nem o agente
 * nem as execuções da B: a única barreira, para `authenticated`, é a policy
 * `tenant_isolation_<tabela>_all`. Também prova que a cascata LGPD limpa
 * motivo e ações das execuções do contato.
 */

const ORG_A = "9127aaaa-0000-4000-8000-000000000001";
const ORG_B = "9127bbbb-0000-4000-8000-000000000002";
const USER_A = "9127aaaa-1111-4000-8000-000000000001";
const USER_B = "9127bbbb-1111-4000-8000-000000000002";
const CT_A = "9127aaaa-3333-4000-8000-000000000001";
const CT_B = "9127bbbb-3333-4000-8000-000000000002";
const AG_A = "9127aaaa-5555-4000-8000-000000000001";
const AG_B = "9127bbbb-5555-4000-8000-000000000002";

function semear(org: string, user: string, ct: string, ag: string, tag: string): string {
  return `
    insert into auth.users (id, email) values ('${user}', 'sa-${tag}@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${org}', 'sa-inv-${tag}', 'Agente Sistema Inv ${tag}', 'SA ${tag}')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${user}', '${org}', 'admin', now())
      on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${ct}', '${org}', 'Agente Sistema Contact ${tag}')
      on conflict (id) do nothing;
    insert into public.system_agents (id, organization_id, name, instructions)
      values ('${ag}', '${org}', 'Agente ${tag}', 'instrução da org ${tag}')
      on conflict (id) do nothing;
    insert into public.system_agent_runs (organization_id, system_agent_id, contact_id, outcome, actions, reason)
      values ('${org}', '${ag}', '${ct}', 'agiu', '[{"tool":"crm_add_tag"}]'::jsonb, 'motivo ${tag}');
  `;
}

beforeAll(() => {
  sql(semear(ORG_A, USER_A, CT_A, AG_A, "a") + semear(ORG_B, USER_B, CT_B, AG_B, "b"));
});

describe.each(["system_agents", "system_agent_runs"] as const)("RLS de %s", (tabela) => {
  it("controle positivo: cada usuário lê a linha da PRÓPRIA organização", () => {
    expect(
      countAs(USER_A, `select count(*) from public.${tabela} where organization_id = '${ORG_A}';`),
    ).toBeGreaterThan(0);
    expect(
      countAs(USER_B, `select count(*) from public.${tabela} where organization_id = '${ORG_B}';`),
    ).toBeGreaterThan(0);
  });

  it("usuário de A NÃO lê nada de B, e o de B nada de A", () => {
    expect(
      countAs(USER_A, `select count(*) from public.${tabela} where organization_id = '${ORG_B}';`),
    ).toBe(0);
    expect(
      countAs(USER_B, `select count(*) from public.${tabela} where organization_id = '${ORG_A}';`),
    ).toBe(0);
  });
});

describe("job_queue e defaults", () => {
  it("o default de daily_run_limit é 500 e o agente nasce desligado", () => {
    const r = sql(
      `select daily_run_limit || '|' || enabled from public.system_agents where id = '${AG_A}';`,
    ).trim();
    expect(r).toBe("500|f");
  });

  it("job_queue aceita system_agent_turn com contato e recusa sem", () => {
    sql(
      `insert into public.job_queue (organization_id, contact_id, kind, payload)
         values ('${ORG_A}', '${CT_A}', 'system_agent_turn', '{}'::jsonb);`,
    );
    expect(() =>
      sql(
        `insert into public.job_queue (organization_id, kind, payload)
           values ('${ORG_A}', 'system_agent_turn', '{}'::jsonb);`,
      ),
    ).toThrow();
  });
});

describe("cascata LGPD", () => {
  it("limpa motivo e ações das execuções do contato e preserva a linha", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG_B}', '${CT_B}', null);`);
    const r = sql(
      `select count(*) || '|' || count(reason) || '|' || count(*) filter (where actions = '[]'::jsonb)
         from public.system_agent_runs where organization_id = '${ORG_B}' and contact_id = '${CT_B}';`,
    ).trim();
    expect(r).toBe("1|0|1");
  });
});
