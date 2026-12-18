import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

/**
 * Embedded Signup da Meta (migration 9130): colunas que as tarefas seguintes leem.
 * O harness de `scripts/test-db.sh` aplica o baseline em install e em update, então
 * a existência destes casos também cobre "reaplicar não duplica nem quebra".
 */
const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});
afterAll(async () => {
  await pool.end();
});

const ESPERADAS: Array<[string, string]> = [
  ["platform_meta_app", "app_id"],
  ["platform_meta_app", "embedded_signup_config_id"],
  ["channel_sessions", "meta_register_pin_encrypted"],
  ["channel_sessions", "meta_register_erro"],
  ["channel_sessions", "meta_register_em"],
  ["channel_sessions", "meta_onboarding_modo"],
];

describe("meta embedded signup — schema", () => {
  it("platform_meta_app e channel_sessions têm as colunas do embedded signup", async () => {
    const { rows } = await pool.query<{
      table_name: string;
      column_name: string;
      is_nullable: string;
      data_type: string;
    }>(
      `select table_name, column_name, is_nullable, data_type from information_schema.columns
       where table_schema = 'public'
         and (table_name, column_name) in (${ESPERADAS.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(",")})`,
      ESPERADAS.flat(),
    );
    expect(rows.map((r) => `${r.table_name}.${r.column_name}`).sort()).toEqual(
      ESPERADAS.map(([t, c]) => `${t}.${c}`).sort(),
    );
    expect(rows.every((r) => r.is_nullable === "YES")).toBe(true);
    expect(rows.find((r) => r.column_name === "meta_register_em")?.data_type).toBe(
      "timestamp with time zone",
    );
  });

  it("meta_onboarding_modo só aceita novo | coexistencia", async () => {
    const { rows } = await pool.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def from pg_constraint c
       where c.conrelid = 'public.channel_sessions'::regclass and c.contype = 'c'
         and pg_get_constraintdef(c.oid) ilike '%meta_onboarding_modo%'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]!.def).toContain("novo");
    expect(rows[0]!.def).toContain("coexistencia");
  });

  it("baseline reaplicado não duplica nem quebra (colunas continuam únicas)", async () => {
    const { rows } = await pool.query(
      `select column_name from information_schema.columns
       where table_schema='public' and table_name='channel_sessions' and column_name = 'meta_register_erro'`,
    );
    expect(rows).toHaveLength(1);
  });
});
