import { beforeAll, describe, expect, it } from "vitest";

import {
  assinar, comoAnon, comoUsuario, criarOrg, criarPlano, criarUsuarios, erroDe, resultado, uuid, valor, vincular,
} from "./cobranca-helpers";
import { sql } from "./gov-helpers";

/**
 * PLANOS EM TOKENS DE IA — migration 9138 (spec 2026-12-28-planos-em-tokens,
 * "Decisões do construtor" 1, 3, 4 e 5). `fn_saldo_de_tokens` é só do servidor;
 * as duas tabelas novas também (nenhuma policy, nenhum grant a anon/authenticated).
 */
const P = "c0b3a9e8-0000-4000-8000";
const SEM_ASSINATURA = uuid(P, 1);
const SEM_COTA = uuid(P, 2);
const COM_COTA = uuid(P, 3);
const EXTRAS = uuid(P, 4);
const CICLO_COM_EXTRAS = uuid(P, 5);
const CICLO_SEM_EXTRAS = uuid(P, 6);
const ANCORA_RECUA = uuid(P, 7);
const LEITURA = uuid(P, 8);
const PLANO_LIVRE = uuid(P, 11);
const PLANO_MIL = uuid(P, 12);
const ADMIN = uuid(P, 21);

function chamada(org: string, tokens: number, chaveDaInstalacao: boolean, quando = "now()"): void {
  sql(`insert into public.llm_calls (organization_id, provider, model, input_tokens, output_tokens,
         cache_read_tokens, cache_write_tokens, chave_da_instalacao, created_at)
       values ('${org}', 'anthropic', 'claude', ${tokens - 3}, 1, 1, 1, ${chaveDaInstalacao}, ${quando});`);
}

function saldo(org: string) {
  return resultado(`public.fn_saldo_de_tokens('${org}')`);
}

function saldoLeitura(org: string) {
  return resultado(`public.fn_saldo_de_tokens_leitura('${org}')`);
}

function ciclos(org: string): string {
  return valor(`select count(*) from public.cobranca_tokens_ciclos where organization_id = '${org}';`);
}

function assinarAtiva(org: string, plano: string): void {
  assinar(org, plano);
  sql(`update public.cobranca_assinaturas set estado = 'ativa', proximo_vencimento = now() + interval '10 days'
        where organization_id = '${org}';`);
}

/** Abre o ciclo ANTERIOR ao atual como se a função o tivesse visto aberto. */
function cicloAnteriorAberto(org: string, cota: number): string {
  const inicioAtual = String(saldo(org).inicio_do_ciclo);
  sql(`insert into public.cobranca_tokens_ciclos (organization_id, inicio_do_ciclo, fim_do_ciclo, cota)
       values ('${org}', '${inicioAtual}'::timestamptz - interval '1 month', '${inicioAtual}', ${cota});`);
  return inicioAtual;
}

beforeAll(() => {
  criarUsuarios([[ADMIN, "admin-tokens@teste.local"]]);
  for (const [i, org] of [SEM_ASSINATURA, SEM_COTA, COM_COTA, EXTRAS, CICLO_COM_EXTRAS, CICLO_SEM_EXTRAS, ANCORA_RECUA, LEITURA].entries()) {
    criarOrg(org, `tokens-${i}`);
  }
  vincular(ADMIN, COM_COTA, "admin");
  criarPlano({ id: PLANO_LIVRE, nome: "Livre" });
  criarPlano({ id: PLANO_MIL, nome: "Mil" });
  sql(`update public.cobranca_planos set tokens_ia_mes = 1000 where id = '${PLANO_MIL}';`);
  assinarAtiva(SEM_COTA, PLANO_LIVRE);
  for (const org of [COM_COTA, EXTRAS, CICLO_COM_EXTRAS, CICLO_SEM_EXTRAS, ANCORA_RECUA, LEITURA]) assinarAtiva(org, PLANO_MIL);
});

describe("fn_saldo_de_tokens", () => {
  it("⭐ sem assinatura = ilimitado", () => {
    chamada(SEM_ASSINATURA, 5000, true);
    expect(saldo(SEM_ASSINATURA).restante).toBeNull();
  });

  it("⭐ plano com tokens_ia_mes nulo = ilimitado", () => {
    chamada(SEM_COTA, 5000, true);
    expect(saldo(SEM_COTA).restante).toBeNull();
  });

  it("⭐ só a chave da instalação conta; os 4 tipos de token somam", () => {
    chamada(COM_COTA, 300, true);
    chamada(COM_COTA, 500, false);
    const s = saldo(COM_COTA);
    expect(Number(s.usado_no_ciclo)).toBe(300);
    expect(Number(s.restante)).toBe(700);
    expect(s.fim_do_ciclo).not.toBeNull();
  });

  it("⭐ passou da cota: o excedente sai dos extras; sem extras, restante 0", () => {
    chamada(EXTRAS, 1200, true);
    expect(Number(saldo(EXTRAS).restante)).toBe(0);
    sql(`insert into public.cobranca_tokens_extras (organization_id, quantidade, origem) values ('${EXTRAS}', 500, 'admin');`);
    const s = saldo(EXTRAS);
    expect(Number(s.extras_disponiveis)).toBe(300);
    expect(Number(s.restante)).toBe(300);
  });

  it("⭐ excedente de ciclo fechado consome extras de forma durável", () => {
    sql(`insert into public.cobranca_tokens_extras (organization_id, quantidade, origem, created_at)
         values ('${CICLO_COM_EXTRAS}', 2000, 'admin', now() - interval '3 months');`);
    const inicio = cicloAnteriorAberto(CICLO_COM_EXTRAS, 1000);
    chamada(CICLO_COM_EXTRAS, 1500, true, `'${inicio}'::timestamptz - interval '1 day'`);
    const s = saldo(CICLO_COM_EXTRAS);
    expect(Number(s.usado_no_ciclo)).toBe(0);
    expect(Number(s.extras_disponiveis)).toBe(1500);
    expect(Number(s.restante)).toBe(2500);
    expect(valor(`select debito_extras from public.cobranca_tokens_ciclos
                   where organization_id = '${CICLO_COM_EXTRAS}' and fechado_em is not null;`)).toBe("500");
    expect(Number(saldo(CICLO_COM_EXTRAS).extras_disponiveis)).toBe(1500); // idempotente
  });

  it("⭐ excedente sem extras não vira dívida: o ciclo novo começa com a cota cheia", () => {
    const inicio = cicloAnteriorAberto(CICLO_SEM_EXTRAS, 1000);
    chamada(CICLO_SEM_EXTRAS, 1500, true, `'${inicio}'::timestamptz - interval '1 day'`);
    expect(Number(saldo(CICLO_SEM_EXTRAS).restante)).toBe(1000);
    sql(`insert into public.cobranca_tokens_extras (organization_id, quantidade, origem) values ('${CICLO_SEM_EXTRAS}', 100, 'admin');`);
    expect(Number(saldo(CICLO_SEM_EXTRAS).extras_disponiveis)).toBe(100);
  });

  it("⭐ troca de plano no meio do ciclo vale na hora", () => {
    assinarAtiva(COM_COTA, PLANO_LIVRE);
    expect(saldo(COM_COTA).restante).toBeNull();
    assinarAtiva(COM_COTA, PLANO_MIL);
    expect(Number(saldo(COM_COTA).restante)).toBe(700);
  });

  it("⭐ âncora que RECUA (trial → paga com vencimento antes): nenhum token se perde nem conta duas vezes", () => {
    // Trial: ciclo atual termina em now()+25d, logo começou em now()-~5d.
    sql(`update public.cobranca_assinaturas set estado = 'trial', trial_ate = now() + interval '25 days'
          where organization_id = '${ANCORA_RECUA}';`);
    chamada(ANCORA_RECUA, 100, true, "now() - interval '1 day'");
    expect(Number(saldo(ANCORA_RECUA).usado_no_ciclo)).toBe(100);
    // Vira paga com vencimento em now()+10d: o ciclo novo começou em now()-~20d, ANTES do aberto.
    // Uma chamada no trecho [início novo, início antigo) não estava em ciclo nenhum.
    chamada(ANCORA_RECUA, 40, true, "now() - interval '15 days'");
    sql(`update public.cobranca_assinaturas set estado = 'ativa', proximo_vencimento = now() + interval '10 days'
          where organization_id = '${ANCORA_RECUA}';`);
    expect(Number(saldoLeitura(ANCORA_RECUA).usado_no_ciclo)).toBe(140);
    const s = saldo(ANCORA_RECUA);
    expect(Number(s.usado_no_ciclo)).toBe(140);
    expect(Number(s.restante)).toBe(860);
    expect(Number(saldo(ANCORA_RECUA).usado_no_ciclo)).toBe(140); // idempotente
    expect(ciclos(ANCORA_RECUA)).toBe("1"); // o aberto antigo saiu, sem ciclo de comprimento zero
  });

  it("⭐ fn_saldo_de_tokens_leitura dá o mesmo saldo e NÃO grava nem fecha ciclo", () => {
    sql(`insert into public.cobranca_tokens_extras (organization_id, quantidade, origem, created_at)
         values ('${LEITURA}', 2000, 'admin', now() - interval '3 months');`);
    const inicio = cicloAnteriorAberto(LEITURA, 1000); // grava 2 ciclos (atual + anterior aberto)
    chamada(LEITURA, 1500, true, `'${inicio}'::timestamptz - interval '1 day'`);
    chamada(LEITURA, 200, true);
    const antes = valor(`select string_agg(inicio_do_ciclo::text || coalesce(fechado_em::text, '-') || coalesce(debito_extras::text, '-'), ',' order by inicio_do_ciclo)
                           from public.cobranca_tokens_ciclos where organization_id = '${LEITURA}';`);
    const l = saldoLeitura(LEITURA);
    expect(valor(`select string_agg(inicio_do_ciclo::text || coalesce(fechado_em::text, '-') || coalesce(debito_extras::text, '-'), ',' order by inicio_do_ciclo)
                    from public.cobranca_tokens_ciclos where organization_id = '${LEITURA}';`)).toBe(antes);
    expect(Number(l.extras_disponiveis)).toBe(1500);
    expect(Number(l.usado_no_ciclo)).toBe(200);
    const e = saldo(LEITURA);
    expect(l).toEqual(e);
    expect(saldoLeitura(LEITURA)).toEqual(e);
  });

  it("⭐ crédito acima de 1e15 em módulo é recusado pelo banco", () => {
    expect(erroDe(`insert into public.cobranca_tokens_extras (organization_id, quantidade, origem) values ('${LEITURA}', 1000000000000001, 'admin');`)).toMatch(/23514/);
    expect(erroDe(`insert into public.cobranca_tokens_extras (organization_id, quantidade, origem) values ('${LEITURA}', -1000000000000001, 'admin');`)).toMatch(/23514/);
  });
});

describe("só o servidor alcança", () => {
  it("⭐ anon e authenticated não executam a função nem leem/escrevem as tabelas", () => {
    for (const comando of [
      `select public.fn_saldo_de_tokens('${COM_COTA}')`,
      `select public.fn_saldo_de_tokens_leitura('${COM_COTA}')`,
      `select count(*) from public.cobranca_tokens_extras`,
      `select count(*) from public.cobranca_tokens_ciclos`,
      `insert into public.cobranca_tokens_extras (organization_id, quantidade, origem) values ('${COM_COTA}', 1, 'admin')`,
    ]) {
      expect(erroDe(comoAnon(comando))).toMatch(/permission denied/);
      expect(erroDe(comoUsuario(ADMIN, comando))).toMatch(/permission denied/);
    }
  });

  it("quantidade zero e origem fora do vocabulário são recusadas", () => {
    expect(erroDe(`insert into public.cobranca_tokens_extras (organization_id, quantidade, origem) values ('${COM_COTA}', 0, 'admin');`)).toMatch(/23514/);
    expect(erroDe(`insert into public.cobranca_tokens_extras (organization_id, quantidade, origem) values ('${COM_COTA}', 1, 'x');`)).toMatch(/23514/);
  });
});
