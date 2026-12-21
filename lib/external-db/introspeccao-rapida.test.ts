import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Medido num ERP real (470 tabelas, 7.703 colunas): a leitura por
// information_schema levou 73,8 s — estoura o statement_timeout de 10 s e a
// tela mostra "Não foi possível ler o catálogo". Pelo pg_catalog, 0,09 s com o
// mesmo resultado.
const fonte = readFileSync("lib/external-db/introspeccao.ts", "utf8");
const sql = fonte.match(/const SQL_CATALOGO = `([\s\S]*?)`;/)?.[1] ?? "";

describe("catálogo do banco externo", () => {
  it("não lê pelas views lentas do information_schema", () => {
    expect(sql).not.toBe("");
    expect(sql).not.toMatch(/from\s+information_schema|join\s+information_schema/i);
  });

  it("só lista o que o usuário do banco pode ler", () => {
    expect(sql).toMatch(/has_schema_privilege/);
    expect(sql).toMatch(/has_any_column_privilege/);
  });

  it("descarta coluna de sistema e coluna apagada", () => {
    expect(sql).toMatch(/attnum\s*>\s*0/);
    expect(sql).toMatch(/not\s+a\.attisdropped/);
  });
});
