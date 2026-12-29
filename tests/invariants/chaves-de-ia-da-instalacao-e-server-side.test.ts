/**
 * `platform_ai_keys` (migration 9140) É SERVER-SIDE ONLY — mesmo molde de
 * `configuracao-de-smtp-e-server-side.test.ts`: mede privilégio, comportamento
 * (`permission denied`), RLS sem policy e a cifra da chave.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABELA = "platform_ai_keys";

function erroSob(papel: string, comando: string): string | null {
  try {
    sql(`set role ${papel};\n${comando};\nreset role;`);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function esperaBarrado(papel: string, comando: string): void {
  const erro = erroSob(papel, comando);
  expect(erro, `\`${papel}\` executou "${comando}" SEM erro — a tabela está exposta`).not.toBeNull();
  expect(erro).toContain("permission denied");
}

function privilegiosDe(papel: string): string {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
      from information_schema.role_table_grants
     where table_schema = 'public' and table_name = '${TABELA}' and grantee = '${papel}';
  `).trim();
}

beforeAll(() => {
  sql(`delete from public.${TABELA};`);
  sql(`
    insert into private.app_secrets (name, value)
    values ('nuvemshop_oauth_key', 'chave-de-teste-do-harness-0255-nao-e-segredo')
    on conflict (name) do nothing;
  `);
});

afterAll(() => {
  sql(`delete from public.${TABELA};`);
});

describe("o PostgREST não serve as chaves de IA da instalação", () => {
  it("`anon` e `authenticated` não têm privilégio nenhum", () => {
    expect(privilegiosDe("anon")).toBe("NENHUM");
    expect(privilegiosDe("authenticated")).toBe("NENHUM");
  });

  it("`service_role` tem — controle positivo", () => {
    const p = privilegiosDe("service_role");
    for (const x of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(p).toContain(x);
  });

  it("`anon` e `authenticated` são BARRADOS", () => {
    esperaBarrado("anon", `select provider from public.${TABELA}`);
    esperaBarrado("authenticated", `select provider from public.${TABELA}`);
  });

  it("RLS ligada e sem policy", () => {
    expect(sql(`select relrowsecurity from pg_class where oid = 'public.${TABELA}'::regclass;`).trim()).toBe("t");
    expect(sql(`select count(*) from pg_policies where schemaname='public' and tablename='${TABELA}';`).trim()).toBe(
      "0",
    );
  });
});

describe("a chave é gravada cifrada", () => {
  it("não se lê em claro e volta pela decifra", () => {
    const chave = "sk-teste-9140-nao-e-segredo";
    sql(`
      insert into public.${TABELA} (provider, api_key_encrypted, ultimos4)
      values ('openai', public.fn_encrypt_oauth('${chave}'), 'egre')
      on conflict (provider) do update set api_key_encrypted = excluded.api_key_encrypted;
    `);
    const cru = sql(`select encode(api_key_encrypted, 'escape') from public.${TABELA} where provider='openai';`);
    expect(cru.includes(chave)).toBe(false);
    expect(sql(`select public.fn_decrypt_oauth(api_key_encrypted) from public.${TABELA} where provider='openai';`).trim()).toBe(
      chave,
    );
  });

  it("provedor fora do vocabulário é recusado", () => {
    let erro: string | null = null;
    try {
      sql(`insert into public.${TABELA} (provider, api_key_encrypted, ultimos4) values ('google', '\\x00', 'x');`);
    } catch (err) {
      erro = motivoDoErro(err);
    }
    expect(erro).not.toBeNull();
  });
});
