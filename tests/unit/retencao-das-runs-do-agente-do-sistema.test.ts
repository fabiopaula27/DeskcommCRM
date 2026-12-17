/**
 * O CRON PODA O HISTÓRICO DO AGENTE DO SISTEMA — 90 DIAS (migration 9127).
 *
 * `system_agent_runs` ganha uma linha por turno do agente e não tinha poda. O
 * que este arquivo mede, no lado do TypeScript:
 *
 *   1. o cron drena `fn_expurgar_runs_do_agente_do_sistema` pelo mesmo laço das
 *      irmãs, com o prazo declarado em `lib/retencao/politica.ts` (90 dias);
 *   2. rodada que só apagou histórico do agente ainda deixa rastro;
 *   3. o corpo do SQL no baseline é LITERALMENTE o da migration, e o padrão e o
 *      piso dele são os números do TypeScript.
 *
 * Que a linha de 91 dias sai e a de 89 fica é medido contra um Postgres de
 * verdade em `tests/invariants/runs-do-agente-do-sistema-tem-prazo.test.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  type PodaDb,
  TAMANHO_DO_LOTE,
  houveEfeito,
  podarHistorico,
} from "@/app/api/v1/cron/data-retention/route";
import {
  RETENCAO_RUNS_DO_AGENTE_DO_SISTEMA_DIAS_PADRAO,
  RETENCAO_RUNS_DO_AGENTE_DO_SISTEMA_DIAS_PISO,
} from "@/lib/retencao/politica";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: "segredo", INTERNAL_SECRET: "" },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ data: 0, error: null }) }),
}));

const FN = "fn_expurgar_runs_do_agente_do_sistema";
const RAIZ = join(__dirname, "..", "..");
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(RAIZ, "supabase", "migrations", "20261217120000_9127_agente_do_sistema.sql"),
  "utf8",
);
const CRON = readFileSync(join(RAIZ, "app", "api", "v1", "cron", "data-retention", "route.ts"), "utf8");

function bancoGravador(devolve: Record<string, number[]> = {}) {
  const chamadas: { nome: string; dias: number; limite: number }[] = [];
  const restante = Object.fromEntries(Object.entries(devolve).map(([k, v]) => [k, [...v]]));
  const db: PodaDb = {
    async rpc(nome, args) {
      chamadas.push({ nome, dias: args.p_retencao_dias, limite: args.p_limite });
      return { data: restante[nome]?.shift() ?? 0, error: null };
    },
    async apagarRascunhos() {
      return { data: 0, error: null };
    },
    async enfileirarMidia() {
      return { data: { vencidas: 0, orfas: 0 }, error: null };
    },
  };
  return { db, chamadas };
}

const daPoda = (c: { nome: string; dias: number; limite: number }[]) => c.filter((x) => x.nome === FN);

describe("o cron drena o histórico do agente do sistema com 90 dias", () => {
  it("uma chamada com o padrão de 90 dias e o lote do laço", async () => {
    const { db, chamadas } = bancoGravador();
    const r = await podarHistorico(db, {});
    expect(RETENCAO_RUNS_DO_AGENTE_DO_SISTEMA_DIAS_PADRAO).toBe(90);
    expect(daPoda(chamadas)).toEqual([{ nome: FN, dias: 90, limite: TAMANHO_DO_LOTE }]);
    expect(r.retencao_runs_do_agente_do_sistema_dias).toBe(90);
  });

  it("drena em lotes: lote cheio pede outro, lote incompleto para", async () => {
    const { db, chamadas } = bancoGravador({ [FN]: [TAMANHO_DO_LOTE, 4] });
    const r = await podarHistorico(db, {});
    expect(daPoda(chamadas)).toHaveLength(2);
    expect(r.runs_do_agente_do_sistema_apagadas).toBe(TAMANHO_DO_LOTE + 4);
    expect(r.lotes_runs_do_agente_do_sistema).toBe(2);
    expect(r.runs_do_agente_do_sistema_tem_resto).toBe(false);
  });

  it("a falha da poda é NOMEADA e não derruba as irmãs", async () => {
    const { db, chamadas } = bancoGravador();
    const original = db.rpc.bind(db);
    db.rpc = async (nome, args) =>
      nome === FN ? { data: null, error: { message: "permission denied" } } : original(nome, args);
    const r = await podarHistorico(db, {});
    expect(r.falhas).toEqual([expect.stringContaining(FN)]);
    expect(chamadas.some((c) => c.nome === "fn_expurgar_traco_do_turno_vencido")).toBe(true);
  });
});

describe("rodada que só apagou histórico do agente ainda audita", () => {
  it("apagou → houve efeito", async () => {
    const { db } = bancoGravador({ [FN]: [3] });
    const r = await podarHistorico(db, {});
    expect(r.runs_do_agente_do_sistema_apagadas).toBe(3);
    expect(houveEfeito(r)).toBe(true);
  });

  it("nada apagado → sem efeito", async () => {
    const { db } = bancoGravador();
    expect(houveEfeito(await podarHistorico(db, {}))).toBe(false);
  });
});

describe("o SQL: forma da família e mesmos números do TypeScript", () => {
  function corpo(fonte: string): string {
    const i = fonte.lastIndexOf(`create or replace function public.${FN}(`);
    expect(i, `INSTRUMENTO: ${FN} ausente`).toBeGreaterThan(-1);
    return fonte.slice(i, fonte.indexOf("$$;", i));
  }

  it("o corpo do baseline é o MESMO da migration 9127", () => {
    expect(corpo(BASELINE)).toBe(corpo(MIGRATION));
  });

  it("é definer, sem seletor de linha, e o piso mora no corpo", () => {
    const c = corpo(BASELINE);
    expect(c).toContain("security definer");
    expect(c).toContain("set search_path = public, pg_temp");
    expect(c).toMatch(
      new RegExp(
        `create or replace function public\\.${FN}\\(\\s*p_retencao_dias int default null,\\s*p_limite int default null\\s*\\)`,
      ),
    );
    expect(c).toContain(
      `greatest(coalesce(p_retencao_dias, ${RETENCAO_RUNS_DO_AGENTE_DO_SISTEMA_DIAS_PADRAO}), ${RETENCAO_RUNS_DO_AGENTE_DO_SISTEMA_DIAS_PISO})`,
    );
    expect(c).toContain("limit v_limite");
  });

  it("revogada das duas origens e concedida só ao servidor, nos DOIS artefatos", () => {
    for (const fonte of [BASELINE, MIGRATION]) {
      expect(fonte).toContain(
        `revoke execute on function public.${FN}(int,int) from public, anon, authenticated;`,
      );
      expect(fonte).toContain(`grant  execute on function public.${FN}(int,int) to service_role;`);
    }
  });

  it("o cron a chama pelo laço comum", () => {
    expect(CRON).toMatch(new RegExp(`executarDreno\\(falhas, "${FN}"`));
  });
});
