import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const raiz = process.cwd();
const migration = readFileSync(
  join(raiz, "supabase/migrations/20261217120000_9127_agente_do_sistema.sql"),
  "utf8",
);
const baseline = readFileSync(join(raiz, "supabase/baseline.sql"), "utf8");
const marca = "-- ---- agente do sistema (migration 9127) ----";
const apendice = baseline.includes(marca)
  ? baseline.slice(baseline.indexOf(marca))
  : "";

// O bloco ÚNICO de job_queue_kind_check (a última definição vence).
function ultimoCheck(s: string, nome: string): string {
  const i = s.lastIndexOf(`add constraint ${nome}`);
  if (i < 0) return "";
  return s.slice(i, s.indexOf(";", i));
}

describe("agente do sistema — schema (migration 9127)", () => {
  it("o apêndice do baseline existe", () => {
    expect(apendice.length).toBeGreaterThan(0);
  });

  for (const [nome, sql] of [
    ["migration", migration],
    ["baseline", apendice],
  ] as const) {
    it(`${nome}: cria as duas tabelas com RLS`, () => {
      expect(sql).toMatch(/create table if not exists public\.system_agents\s*\(/);
      expect(sql).toMatch(/create table if not exists public\.system_agent_runs\s*\(/);
      expect(sql).toContain("tenant_isolation_system_agents_all");
      expect(sql).toContain("tenant_isolation_system_agent_runs_all");
      expect(sql).toMatch(/daily_run_limit\s+int(eger)?\s+not null default 500/);
    });

    it(`${nome}: escrita só pelo servidor, credencial da mesma org`, () => {
      expect(sql).toContain(
        "revoke insert, update, delete, truncate on public.system_agents, public.system_agent_runs from anon, authenticated;",
      );
      expect(sql).toMatch(
        /references public\.ai_provider_credentials \(organization_id, id\)\s+on delete set null \(credential_id\)/,
      );
    });

    it(`${nome}: a cascata LGPD limpa as execuções do contato`, () => {
      expect(sql).toMatch(
        /update public\.system_agent_runs set\s+reason = null,\s+actions = '\[\]'::jsonb/,
      );
    });
  }

  it("job_queue aceita system_agent_turn (migration e bloco único do baseline)", () => {
    for (const sql of [migration, baseline]) {
      expect(ultimoCheck(sql, "job_queue_kind_check")).toContain("'system_agent_turn'");
      expect(ultimoCheck(sql, "job_queue_turn_needs_contact")).toContain(
        "'system_agent_turn'",
      );
    }
  });

  it("a migration tem linha -- manifest:", () => {
    expect(migration).toMatch(/^-- manifest: .+/m);
  });

  it("migration: derruba também o CHECK de contato anônimo legado, pela definição", () => {
    const i = migration.indexOf("drop constraint if exists job_queue_turn_needs_contact");
    const j = migration.indexOf("add constraint job_queue_turn_needs_contact");
    const entre = migration.slice(i, j);
    expect(entre).toMatch(/pg_get_constraintdef\(oid\) ilike '%contact_id is not null%'/);
    expect(entre).toMatch(/contype\s*=\s*'c'/);
    expect(entre).toMatch(/execute format\('alter table public\.job_queue drop constraint %I'/);
  });
});
