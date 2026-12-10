import { beforeAll, describe, expect, it } from "vitest";

import { countAs, sql, tableExists, writeCountAs } from "./gov-helpers";

/**
 * `prospecting_receita_settings` (migration 9124): isolamento entre organizações
 * e sigilo da chave cifrada. `authenticated` só lê colunas não secretas; o
 * ciphertext/iv/tag é do service_role.
 */

const ORG_A = "9124aaaa-0000-4000-8000-000000000001";
const ORG_B = "9124bbbb-0000-4000-8000-000000000002";
const USER_A = "9124aaaa-1111-4000-8000-000000000001";
const USER_B = "9124bbbb-1111-4000-8000-000000000002";

function semear(org: string, user: string, tag: string): string {
  return `
    insert into auth.users (id, email) values ('${user}', 'rc-${tag}@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${org}', 'rc-inv-${tag}', 'Receita Inv ${tag}', 'RC ${tag}')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${user}', '${org}', 'admin', now())
      on conflict do nothing;
    insert into public.prospecting_receita_settings
      (organization_id, base_url, api_key_ciphertext, api_key_iv, api_key_tag, api_key_last4)
      values ('${org}', 'https://receita.${tag}.test', '\\x01'::bytea, '\\x02'::bytea, '\\x03'::bytea, 'abcd')
      on conflict (organization_id) do nothing;
  `;
}

beforeAll(() => {
  expect(tableExists("prospecting_receita_settings")).toBe(true);
  sql(semear(ORG_A, USER_A, "a") + semear(ORG_B, USER_B, "b"));
});

describe("prospecting_receita_settings", () => {
  it("controle positivo: cada usuário lê a linha da PRÓPRIA organização", () => {
    expect(
      countAs(USER_A, `select count(*) from public.prospecting_receita_settings where organization_id = '${ORG_A}';`),
    ).toBe(1);
  });

  it("usuário de A NÃO lê a linha de B", () => {
    expect(
      countAs(USER_A, `select count(*) from public.prospecting_receita_settings where organization_id = '${ORG_B}';`),
    ).toBe(0);
  });

  it("authenticated NÃO escreve: UPDATE e DELETE são negados por GRANT (permission denied), não por RLS", () => {
    // Não é prova de RLS: `authenticated` não tem privilégio de escrita na tabela,
    // então o Postgres recusa antes de avaliar a policy. `writeCountAs` só
    // converte "row-level security" em 0 e relança o resto, por isso a asserção
    // é feita direto sobre o erro.
    for (const dml of [
      `update public.prospecting_receita_settings set updated_at = now() where organization_id = '${ORG_B}'`,
      `delete from public.prospecting_receita_settings where organization_id = '${ORG_B}'`,
    ]) {
      expect(() => writeCountAs(USER_A, dml), dml).toThrow(/permission denied/);
    }
  });

  it("controle positivo: authenticated da própria org lê base_url e api_key_last4", () => {
    const out = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${USER_A}"}', false);
      select base_url || '|' || api_key_last4 from public.prospecting_receita_settings
        where organization_id = '${ORG_A}';
    `);
    expect(out.split("\n").pop()).toBe("https://receita.a.test|abcd");
  });

  it("controle positivo: service_role lê ciphertext, iv e tag", () => {
    const out = sql(`
      set role service_role;
      select encode(api_key_ciphertext,'hex') || '|' || encode(api_key_iv,'hex') || '|' || encode(api_key_tag,'hex')
        from public.prospecting_receita_settings where organization_id = '${ORG_A}';
    `);
    expect(out.split("\n").pop()).toBe("01|02|03");
  });

  it("anon não lê nada", () => {
    const out = (() => {
      try {
        return sql(`set role anon; select count(*) from public.prospecting_receita_settings;`);
      } catch (e) {
        return String((e as { stderr?: string }).stderr ?? e);
      }
    })();
    expect(out).toMatch(/permission denied/);
  });

  it("authenticated NÃO lê a coluna cifrada, nem por select *", () => {
    for (const q of [
      "select api_key_ciphertext from public.prospecting_receita_settings",
      "select api_key_iv from public.prospecting_receita_settings",
      "select api_key_tag from public.prospecting_receita_settings",
      "select * from public.prospecting_receita_settings",
    ]) {
      let err = "";
      try {
        sql(`
          set role authenticated;
          select set_config('request.jwt.claims', '{"sub":"${USER_A}"}', false);
          ${q};
        `);
      } catch (e) {
        err = String((e as { stderr?: string }).stderr ?? e);
      }
      expect(err, q).toMatch(/permission denied/);
    }
  });
});
