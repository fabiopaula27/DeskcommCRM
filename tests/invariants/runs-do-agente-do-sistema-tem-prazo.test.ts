/**
 * O HISTÓRICO DO AGENTE DO SISTEMA TEM PRAZO DE 90 DIAS (migration 9127).
 *
 * `fn_expurgar_runs_do_agente_do_sistema` apaga `system_agent_runs` mais velho
 * que a janela: 91 dias sai, 89 fica. O piso de 30 mora no CORPO, a função não
 * tem seletor de organização e só o servidor a executa.
 *
 * Roda em `pnpm test:db` (precisa de Postgres com o baseline aplicado).
 */
import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "91279127-0000-4000-8000-000000000001";
const ORG_2 = "91279127-0000-4000-8000-000000000002";
const AG = "91279127-0000-4000-8000-0000000000a1";
const AG_2 = "91279127-0000-4000-8000-0000000000a2";

const conta = (q: string): number => Number(lastLine(sql(q)));

function run(idadeDias: number, org: string = ORG, agente: string = AG): string {
  const id = randomUUID();
  sql(`
    insert into system_agent_runs (id, organization_id, system_agent_id, outcome, created_at)
    values ('${id}', '${org}', '${agente}', 'nada_a_fazer', now() - interval '${idadeDias} days');
  `);
  return id;
}

const existe = (id: string): boolean =>
  conta(`select count(*) from system_agent_runs where id = '${id}'`) === 1;

beforeAll(() => {
  sql(`
    insert into organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'org-runs-9127', 'Org Runs 9127 LTDA', 'Org 9127'),
      ('${ORG_2}', 'org-runs-9127-b', 'Org Runs 9127 B LTDA', 'Org 9127 B')
      on conflict (id) do nothing;
    insert into system_agents (id, organization_id, name) values
      ('${AG}', '${ORG}', 'Agente A'),
      ('${AG_2}', '${ORG_2}', 'Agente B')
      on conflict (id) do nothing;
  `);
});

beforeEach(() => {
  sql(`delete from system_agent_runs where organization_id in ('${ORG}', '${ORG_2}')`);
});

describe("fn_expurgar_runs_do_agente_do_sistema — apaga o vencido, guarda o resto", () => {
  it("91 dias sai e 89 dias fica, com a janela padrão de 90", () => {
    const velha = run(91);
    const recente = run(89);

    expect(conta("select public.fn_expurgar_runs_do_agente_do_sistema(90, 10000)")).toBe(1);
    expect([existe(velha), existe(recente)]).toEqual([false, true]);
  });

  it("sem argumento nenhum a janela é 90 dias", () => {
    const velha = run(91);
    const recente = run(89);

    expect(conta("select public.fn_expurgar_runs_do_agente_do_sistema()")).toBe(1);
    expect([existe(velha), existe(recente)]).toEqual([false, true]);
  });

  it("o piso de 30 dias não é furado: pedir 1 dia só alcança o que passa de 30", () => {
    const deVinte = run(20);
    const deQuarenta = run(40);

    expect(conta("select public.fn_expurgar_runs_do_agente_do_sistema(1, 10000)")).toBe(1);
    expect([existe(deVinte), existe(deQuarenta)]).toEqual([true, false]);
  });

  it("o lote é respeitado e a sobra fica para a próxima rodada", () => {
    const velhas = [0, 1, 2].map((i) => run(200 + i));

    expect(conta("select public.fn_expurgar_runs_do_agente_do_sistema(90, 2)")).toBe(2);
    expect(velhas.map(existe)).toEqual([true, false, false]);
    expect(conta("select public.fn_expurgar_runs_do_agente_do_sistema(90, 2)")).toBe(1);
    expect(velhas.map(existe)).toEqual([false, false, false]);
  });

  it("não tem seletor de linha: apaga o vencido de TODAS as organizações", () => {
    const daA = run(200);
    const daB = run(200, ORG_2, AG_2);

    expect(conta("select public.fn_expurgar_runs_do_agente_do_sistema(90, 10000)")).toBe(2);
    expect([existe(daA), existe(daB)]).toEqual([false, false]);
  });
});

describe("a função só é executável pelo servidor", () => {
  it.each(["anon", "authenticated"])("%s não executa", (papel) => {
    expect(
      sql(
        `select has_function_privilege('${papel}', 'public.fn_expurgar_runs_do_agente_do_sistema(int,int)', 'EXECUTE')`,
      ),
    ).toBe("f");
  });

  it("controle positivo: service_role executa", () => {
    expect(
      sql(
        "select has_function_privilege('service_role', 'public.fn_expurgar_runs_do_agente_do_sistema(int,int)', 'EXECUTE')",
      ),
    ).toBe("t");
  });
});
