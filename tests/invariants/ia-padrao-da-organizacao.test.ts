import { describe, expect, it } from "vitest";

import { columnExists, lastLine, sql } from "./gov-helpers";

/**
 * IA PADRÃO DA ORGANIZAÇÃO — migration 9139 (spec 2026-12-29-ia-padrao-da-organizacao).
 * A flag nasce desligada nas duas tabelas que o motor lê; a configuração da
 * instalação mora em platform_config, que segue fora do alcance de anon/authenticated.
 */
describe("migration 9139 — usa_ia_padrao", () => {
  it.each(["ai_agent_versions", "system_agents"])("%s.usa_ia_padrao existe, not null, default false", (tabela) => {
    expect(columnExists(tabela, "usa_ia_padrao")).toBe(true);
    const linha = lastLine(
      sql(`select is_nullable || '|' || column_default from information_schema.columns
            where table_schema = 'public' and table_name = '${tabela}' and column_name = 'usa_ia_padrao';`),
    );
    expect(linha).toBe("NO|false");
  });

  it("platform_config (onde mora a IA padrão) não tem grant a anon nem authenticated", () => {
    const n = lastLine(
      sql(`select count(*) from information_schema.role_table_grants
            where table_schema = 'public' and table_name = 'platform_config'
              and grantee in ('anon', 'authenticated');`),
    );
    expect(n).toBe("0");
  });
});
