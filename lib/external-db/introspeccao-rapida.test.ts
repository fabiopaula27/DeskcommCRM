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

describe("consultas montadas sobre o catálogo", () => {
  // O SQL_CATALOGO trocou os aliases (c./t. → n./cl./a.); quem o estende com
  // order by / where precisa falar os aliases novos, senão o Postgres recusa e
  // a tela volta a "Não foi possível ler o catálogo".
  it("listarTabelas e descreverTabela não usam aliases do information_schema", () => {
    const usos = fonte.slice(fonte.indexOf("export async function listarTabelas"));
    expect(usos).not.toMatch(/\bc\.(table_schema|table_name|ordinal_position|column_name)\b/);
    expect(usos).toMatch(/order by n\.nspname, cl\.relname, a\.attnum/);
    expect(usos).toMatch(/n\.nspname = \$1 and cl\.relname = \$2/);
  });
});
