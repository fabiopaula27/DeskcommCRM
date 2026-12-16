/**
 * Número principal (migration 9126): a migration existe, revoga as duas origens de
 * EXECUTE, varre o catálogo em vez de lista fixa, e o baseline a espelha por inteiro.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const MIGRATION = readFileSync(
  join(RAIZ, "supabase", "migrations", "20261216120000_9126_numero_principal.sql"),
  "utf8",
);
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
const SIG = "public.fn_transferir_servicos_do_canal(uuid, uuid, uuid)";

describe("migration 9126 · número principal", () => {
  it("tem a linha -- manifest:", () => {
    expect(MIGRATION).toMatch(/^-- manifest: \S/m);
  });

  it("cria o selo e o índice único parcial", () => {
    expect(MIGRATION).toContain("add column if not exists is_principal boolean not null default false");
    expect(MIGRATION).toContain("channel_sessions_principal_por_org");
    expect(MIGRATION).toContain("where is_principal and archived_at is null");
  });

  it("cria a função e revoga as duas origens de EXECUTE", () => {
    expect(MIGRATION).toContain("create or replace function public.fn_transferir_servicos_do_canal");
    expect(MIGRATION).toContain(`revoke execute on function ${SIG} from public, anon`);
    expect(MIGRATION).toContain(`grant execute on function ${SIG} to service_role`);
  });

  it("varre o catálogo (pg_constraint), com SQL dinâmico por format", () => {
    expect(MIGRATION).toContain("pg_constraint");
    expect(MIGRATION).toContain("pg_index");
    expect(MIGRATION).toMatch(/format\('update %s set %I/);
  });

  it("o baseline contém o bloco e a migration inteira, antes da varredura final", () => {
    expect(BASELINE).toContain("-- ---- numero principal (migration 9126) ----");
    expect(BASELINE.includes(MIGRATION)).toBe(true);
    const bloco = BASELINE.indexOf("-- ---- numero principal (migration 9126) ----");
    const varredura = BASELINE.lastIndexOf("-- ---- VARREDURA anon:");
    expect(bloco).toBeGreaterThan(0);
    expect(bloco).toBeLessThan(varredura);
  });

  it("a trava da versão publicada continua a última definição e poupa só a conexão", () => {
    const i = BASELINE.lastIndexOf("create or replace function fn_ai_agent_version_content_immutable()");
    expect(i).toBeGreaterThan(BASELINE.indexOf("-- ---- numero principal (migration 9126) ----"));
    const corpo = BASELINE.slice(i, BASELINE.indexOf("$fn$;", i));
    expect(corpo).toContain("deskcomm.transferencia_de_canal");
    expect(corpo).toContain("new.system_prompt          is distinct from old.system_prompt");
    expect(corpo).toContain("new.reply_min_interval_ms  is distinct from old.reply_min_interval_ms");
  });
  it("marca a conexão de origem como já transferida", () => {
    expect(MIGRATION).toContain("servicos_transferidos_para");
    expect(BASELINE).toContain("servicos_transferidos_para");
  });
});
