import { beforeAll, describe, expect, it } from "vitest";

import { countAs, sql } from "./gov-helpers";
import {
  assentosOcupados, assinar, chaveDeCobranca, comoAnon, comoServidor, comoUsuario, criarOrg, criarPlano,
  criarUsuarios, erroDe, insercaoDeVinculo, uuid, valor, vincular,
} from "./cobranca-helpers";

/**
 * MENU SERVIÇOS (migration 9141). Catálogo do revendedor com visibilidade por
 * organização, contratações e pagamentos isolados por tenant, escrita só pelo
 * servidor, e os assentos `usuario_adicional` ativos somados em
 * fn_limite_do_plano — tela e trigger leem o mesmo número. A suspensão não
 * expulsa ninguém: só barra a próxima entrada.
 */

const P = "c0b09141-0000-4000-8000";
const ORG_A = uuid(P, 1);
const ORG_B = uuid(P, 2);
const ORG_C = uuid(P, 3);
const ORG_D = uuid(P, 4);
const ORG_E = uuid(P, 5);
const pessoa = (n: number) => uuid(P, 100 + n);
const PLANO_2 = uuid(P, 901);
const PLANO_SEM_TETO = uuid(P, 902);
const SERVICO_TODOS = uuid(P, 501);
const SERVICO_SO_A = uuid(P, 502);
const SERVICO_ASSENTO = uuid(P, 503);
const CONTRATACAO_A = uuid(P, 601);
const PAGAMENTO_A = uuid(P, 701);

function servico(id: string, efeito: "tokens" | "usuario_adicional" | "outro", alvo: string | null): void {
  sql(`insert into public.cobranca_servicos (id, nome, preco_cents, cobranca, efeito, tokens_quantidade, organizacao_alvo)
         values ('${id}', 'Serviço ${id.slice(-3)}', 1000, 'mensal', '${efeito}',
                 ${efeito === "tokens" ? 1000 : "null"}, ${alvo === null ? "null" : `'${alvo}'`})
         on conflict (id) do nothing;`);
}

function contratacao(id: string, org: string, servicoId: string, efeito: string, situacao: string): void {
  sql(`insert into public.cobranca_servicos_contratacoes
         (id, organization_id, servico_id, situacao, cobranca, efeito, nome_snapshot, preco_cents_snapshot)
       values ('${id}', '${org}', '${servicoId}', '${situacao}', 'mensal', '${efeito}', 'snap', 1000)
       on conflict (id) do update set situacao = excluded.situacao;`);
}

beforeAll(() => {
  const gente: Array<readonly [string, string]> = [];
  for (let n = 1; n <= 12; n++) gente.push([pessoa(n), `pessoa-${n}-servicos-9141@invariant.test`]);
  criarUsuarios(gente);
  criarPlano({ id: PLANO_2, nome: "Duas pessoas 9141", maxAssentos: 2 });
  criarPlano({ id: PLANO_SEM_TETO, nome: "Sem teto 9141" });
  criarOrg(ORG_A, "servicos-a");
  criarOrg(ORG_B, "servicos-b");
  criarOrg(ORG_C, "servicos-c");
  criarOrg(ORG_D, "servicos-d");
  criarOrg(ORG_E, "servicos-e");
  vincular(pessoa(1), ORG_A, "admin");
  vincular(pessoa(2), ORG_B, "admin");
  chaveDeCobranca("ligado");
  servico(SERVICO_TODOS, "tokens", null);
  servico(SERVICO_SO_A, "outro", ORG_A);
  servico(SERVICO_ASSENTO, "usuario_adicional", null);
  contratacao(CONTRATACAO_A, ORG_A, SERVICO_TODOS, "tokens", "ativa");
  sql(`insert into public.cobranca_servicos_pagamentos
         (id, organization_id, contratacao_id, provedor, pagamento_ref, valor_cents, vencimento)
       values ('${PAGAMENTO_A}', '${ORG_A}', '${CONTRATACAO_A}', 'stripe', 'cs_9141_a', 1000, current_date)
       on conflict (id) do nothing;`);
});

describe("menu Serviços — isolamento", () => {
  it("org B não lê contratação nem pagamento da org A", () => {
    expect(countAs(pessoa(2), `select count(*) from public.cobranca_servicos_contratacoes where id = '${CONTRATACAO_A}';`)).toBe(0);
    expect(countAs(pessoa(2), `select count(*) from public.cobranca_servicos_pagamentos where id = '${PAGAMENTO_A}';`)).toBe(0);
    // controle: o dono lê os seus
    expect(countAs(pessoa(1), `select count(*) from public.cobranca_servicos_contratacoes where id = '${CONTRATACAO_A}';`)).toBe(1);
    expect(countAs(pessoa(1), `select count(*) from public.cobranca_servicos_pagamentos where id = '${PAGAMENTO_A}';`)).toBe(1);
  });

  it("serviço direcionado a A é invisível para B (e visível para A)", () => {
    expect(countAs(pessoa(2), `select count(*) from public.cobranca_servicos where id = '${SERVICO_SO_A}';`)).toBe(0);
    expect(countAs(pessoa(1), `select count(*) from public.cobranca_servicos where id = '${SERVICO_SO_A}';`)).toBe(1);
    expect(countAs(pessoa(2), `select count(*) from public.cobranca_servicos where id = '${SERVICO_TODOS}';`)).toBe(1);
  });

  it("serviço arquivado some do catálogo da sessão", () => {
    const id = uuid(P, 504);
    servico(id, "outro", null);
    sql(`update public.cobranca_servicos set arquivado_em = now() where id = '${id}';`);
    expect(countAs(pessoa(1), `select count(*) from public.cobranca_servicos where id = '${id}';`)).toBe(0);
  });

  it("authenticated não insere contratação nem pagamento, nem edita o catálogo", () => {
    expect(erroDe(comoUsuario(pessoa(1), `insert into public.cobranca_servicos_contratacoes
        (organization_id, servico_id, cobranca, efeito, nome_snapshot, preco_cents_snapshot)
        values ('${ORG_A}', '${SERVICO_TODOS}', 'mensal', 'tokens', 'x', 1)`))).toContain("42501");
    expect(erroDe(comoUsuario(pessoa(1), `update public.cobranca_servicos_pagamentos set situacao = 'pago'
        where id = '${PAGAMENTO_A}'`))).toContain("42501");
    expect(erroDe(comoUsuario(pessoa(1), `update public.cobranca_servicos set preco_cents = 1
        where id = '${SERVICO_TODOS}'`))).toContain("42501");
  });

  it("anon não lê as tabelas nem executa fn_assentos_adicionais", () => {
    expect(erroDe(comoAnon(`select count(*) from public.cobranca_servicos`))).toContain("42501");
    expect(erroDe(comoAnon(`select public.fn_assentos_adicionais('${ORG_A}')`))).toContain("42501");
    expect(erroDe(comoUsuario(pessoa(1), `select public.fn_assentos_adicionais('${ORG_B}')`))).toContain("42501");
  });

  it("um pagamento VIVO por ciclo; o encerrado dá lugar a outro no mesmo vencimento", () => {
    expect(erroDe(`insert into public.cobranca_servicos_pagamentos
        (organization_id, contratacao_id, provedor, pagamento_ref, valor_cents, vencimento)
        values ('${ORG_A}', '${CONTRATACAO_A}', 'stripe', 'cs_9141_outro', 1000, current_date);`)).toContain("23505");
    sql(`update public.cobranca_servicos_pagamentos set situacao = 'encerrado' where id = '${PAGAMENTO_A}';`);
    expect(erroDe(`insert into public.cobranca_servicos_pagamentos
        (organization_id, contratacao_id, provedor, pagamento_ref, valor_cents, vencimento)
        values ('${ORG_A}', '${CONTRATACAO_A}', 'stripe', 'cs_9141_novo', 1000, current_date);`)).toBe("");
  });

  it("uma mensalidade viva por serviço e empresa", () => {
    expect(erroDe(`insert into public.cobranca_servicos_contratacoes
        (organization_id, servico_id, situacao, cobranca, efeito, nome_snapshot, preco_cents_snapshot)
        values ('${ORG_A}', '${SERVICO_TODOS}', 'aguardando_pagamento', 'mensal', 'tokens', 'snap', 1000);`)).toContain("23505");
  });
});

describe("menu Serviços — efeito atômico", () => {
  const CONTRATACAO_T = uuid(P, 610);
  const PAGAMENTO_T = uuid(P, 710);

  it("aplica uma vez: tokens creditados uma vez por pagamento e a mensalidade avança um mês", () => {
    sql(`insert into public.cobranca_servicos_contratacoes
           (id, organization_id, servico_id, situacao, cobranca, efeito, nome_snapshot, preco_cents_snapshot, tokens_snapshot)
         values ('${CONTRATACAO_T}', '${ORG_B}', '${SERVICO_TODOS}', 'aguardando_pagamento', 'mensal', 'tokens', 'snap', 1000, 500)
         on conflict (id) do nothing;
         insert into public.cobranca_servicos_pagamentos
           (id, organization_id, contratacao_id, provedor, pagamento_ref, valor_cents, vencimento)
         values ('${PAGAMENTO_T}', '${ORG_B}', '${CONTRATACAO_T}', 'stripe', 'cs_9141_t', 1000, date '2026-01-31')
         on conflict (id) do nothing;`);
    expect(valor(comoServidor(`select public.fn_aplicar_efeito_do_servico('${PAGAMENTO_T}')`))).toBe("aplicado");
    expect(valor(comoServidor(`select public.fn_aplicar_efeito_do_servico('${PAGAMENTO_T}')`))).toBe("ja_aplicado");
    expect(valor(sql(`select count(*) from public.cobranca_tokens_extras where servico_pagamento_id = '${PAGAMENTO_T}'`))).toBe("1");
    expect(valor(sql(`select situacao || ' ' || proximo_vencimento from public.cobranca_servicos_contratacoes where id = '${CONTRATACAO_T}'`)))
      .toBe("ativa 2026-02-28");
  });

  it("falha no meio não deixa nada aplicado (tokens sem quantidade desfaz a guarda)", () => {
    const c = uuid(P, 611);
    const pg = uuid(P, 711);
    sql(`insert into public.cobranca_servicos_contratacoes
           (id, organization_id, servico_id, situacao, cobranca, efeito, nome_snapshot, preco_cents_snapshot)
         values ('${c}', '${ORG_E}', '${SERVICO_TODOS}', 'aguardando_pagamento', 'unica', 'tokens', 'snap', 1000)
         on conflict (id) do nothing;
         insert into public.cobranca_servicos_pagamentos
           (id, organization_id, contratacao_id, provedor, pagamento_ref, valor_cents, vencimento)
         values ('${pg}', '${ORG_E}', '${c}', 'stripe', 'cs_9141_falha', 1000, current_date)
         on conflict (id) do nothing;`);
    expect(erroDe(`select public.fn_aplicar_efeito_do_servico('${pg}')`)).toContain("servico_tokens_sem_quantidade");
    expect(valor(sql(`select situacao || ' ' || coalesce(efeito_aplicado_em::text, 'null') from public.cobranca_servicos_pagamentos where id = '${pg}'`)))
      .toBe("pendente null");
  });

  it("anon e authenticated não executam fn_aplicar_efeito_do_servico", () => {
    expect(erroDe(comoAnon(`select public.fn_aplicar_efeito_do_servico('${PAGAMENTO_T}')`))).toContain("permission denied");
    expect(erroDe(comoUsuario(pessoa(1), `select public.fn_aplicar_efeito_do_servico('${PAGAMENTO_T}')`))).toContain("permission denied");
  });
});

describe("menu Serviços — assentos adicionais", () => {
  it("limite de assentos soma usuario_adicional ativo; suspensa não soma; plano sem teto segue null", () => {
    assinar(ORG_C, PLANO_2);
    const limite = () => valor(comoServidor(`select coalesce(public.fn_limite_do_plano('${ORG_C}', 'assentos')::text, 'null')`));
    expect(limite()).toBe("2");
    contratacao(uuid(P, 602), ORG_C, SERVICO_ASSENTO, "usuario_adicional", "ativa");
    expect(limite()).toBe("3");
    contratacao(uuid(P, 602), ORG_C, SERVICO_ASSENTO, "usuario_adicional", "suspensa");
    expect(limite()).toBe("2");
    assinar(ORG_C, PLANO_SEM_TETO);
    contratacao(uuid(P, 602), ORG_C, SERVICO_ASSENTO, "usuario_adicional", "ativa");
    expect(limite()).toBe("null");
  });

  it("trigger barra o 4º membro com limite 3", () => {
    assinar(ORG_D, PLANO_2);
    contratacao(uuid(P, 603), ORG_D, SERVICO_ASSENTO, "usuario_adicional", "ativa");
    vincular(pessoa(3), ORG_D, "admin");
    vincular(pessoa(4), ORG_D);
    vincular(pessoa(5), ORG_D);
    const e = erroDe(`${insercaoDeVinculo(pessoa(6), ORG_D)};`);
    expect(e).toContain("PT402");
    expect(e).toContain("limite_do_plano:assentos:3");
    expect(assentosOcupados(ORG_D)).toBe(3);
  });

  it("suspensa não derruba membros existentes, só barra o próximo", () => {
    assinar(ORG_E, PLANO_2);
    contratacao(uuid(P, 604), ORG_E, SERVICO_ASSENTO, "usuario_adicional", "ativa");
    vincular(pessoa(7), ORG_E, "admin");
    vincular(pessoa(8), ORG_E);
    vincular(pessoa(9), ORG_E);
    contratacao(uuid(P, 604), ORG_E, SERVICO_ASSENTO, "usuario_adicional", "suspensa");
    expect(valor(`select count(*) from public.user_organizations
                   where organization_id = '${ORG_E}' and revoked_at is null;`)).toBe("3");
    const e = erroDe(`${insercaoDeVinculo(pessoa(10), ORG_E)};`);
    expect(e).toContain("PT402");
    expect(e).toContain("limite_do_plano:assentos:2");
  });
});
