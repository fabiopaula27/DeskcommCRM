import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

/**
 * Relatório de atendimento (Fase 1, migration 9136) contra o Postgres REAL do
 * baseline. Cenário §6.2 da spec: o atendente A recebe (routing) e transfere
 * para B; B conclui. A IA responde antes da humana e NÃO conta como 1ª resposta.
 *
 * Namespace c9136… (exclusivo deste arquivo). Sem PII: e-mails @invariant.test.
 * Timestamps LITERAIS fixos para agregações determinísticas.
 */

const ORG = "c9136000-0000-4000-8000-000000000001";
const ORG_2 = "c9136000-0000-4000-8000-000000000002";
const AGENT_A = "c9136000-1111-4000-8000-000000000001";
const AGENT_B = "c9136000-1111-4000-8000-000000000002";
const MANAGER = "c9136000-1111-4000-8000-000000000003";
const MANAGER_2 = "c9136000-1111-4000-8000-000000000004";
const S1 = "c9136000-2222-4000-8000-000000000001";
const S_ORG2 = "c9136000-2222-4000-8000-000000000002";
const CT1 = "c9136000-3333-4000-8000-000000000001";
const CT_ORG2 = "c9136000-3333-4000-8000-000000000002";
const CV1 = "c9136000-4444-4000-8000-000000000001";
const CV_ORG2 = "c9136000-4444-4000-8000-000000000002";

const FROM = "2026-07-01T00:00:00+00";
const TO = "2026-07-31T00:00:00+00";
const ARGS = `'${FROM}', '${TO}', 'UTC', null, null, null`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT_A}', 'r9136-agent-a@invariant.test'),
      ('${AGENT_B}', 'r9136-agent-b@invariant.test'),
      ('${MANAGER}', 'r9136-manager@invariant.test'),
      ('${MANAGER_2}', 'r9136-manager-2@invariant.test')
    on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}',   'r9136-atend',   'R9136 Atend Org',   'R9136 Atend'),
      ('${ORG_2}', 'r9136-atend-2', 'R9136 Atend Org 2', 'R9136 Atend 2')
    on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT_A}',   '${ORG}',   'agent',   now()),
      ('${AGENT_B}',   '${ORG}',   'agent',   now()),
      ('${MANAGER}',   '${ORG}',   'manager', now()),
      ('${MANAGER_2}', '${ORG_2}', 'manager', now())
    on conflict do nothing;

    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, display_name) values
      ('${S1}',     '${ORG}',   'r9136-s1',     '\\x00'::bytea, 'Numero Um'),
      ('${S_ORG2}', '${ORG_2}', 'r9136-s-org2', '\\x00'::bytea, 'Outra Org');

    insert into public.contacts (id, organization_id, display_name) values
      ('${CT1}', '${ORG}', 'R9136 Contato 1'),
      ('${CT_ORG2}', '${ORG_2}', 'R9136 Contato Org 2');

    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at, assignee_kind) values
      ('${CV1}',     '${ORG}',   '${CT1}',     '${S1}',     'claimed', '${AGENT_B}',   '2026-07-10T12:05:00+00', 'user'),
      ('${CV_ORG2}', '${ORG_2}', '${CT_ORG2}', '${S_ORG2}', 'claimed', '${MANAGER_2}', '2026-07-10T12:00:00+00', 'user');

    insert into public.conversation_assignment_events (organization_id, conversation_id, from_user_id, to_user_id, changed_by, reason, created_at) values
      ('${ORG}', '${CV1}', null,          '${AGENT_A}', null,          'routing',  '2026-07-10T12:00:01+00'),
      ('${ORG}', '${CV1}', '${AGENT_A}',  '${AGENT_B}', '${AGENT_A}',  'transfer', '2026-07-10T12:05:00+00');

    -- cliente 12:00:00; IA 12:00:10 (não conta); A 12:01:00 (1ª humana = 60s); B 12:06:00.
    insert into public.messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, sent_via, sent_by_user_id, sent_at) values
      ('${ORG}', '${CV1}', '${S1}', '${CT1}', 'text', 'inbound',  'crm',  null,         '2026-07-10T12:00:00+00'),
      ('${ORG}', '${CV1}', '${S1}', '${CT1}', 'text', 'outbound', 'ai',   null,         '2026-07-10T12:00:10+00'),
      ('${ORG}', '${CV1}', '${S1}', '${CT1}', 'text', 'outbound', 'user', '${AGENT_A}', '2026-07-10T12:01:00+00'),
      ('${ORG}', '${CV1}', '${S1}', '${CT1}', 'text', 'outbound', 'user', '${AGENT_B}', '2026-07-10T12:06:00+00'),
      ('${ORG_2}', '${CV_ORG2}', '${S_ORG2}', '${CT_ORG2}', 'text', 'inbound', 'crm', null, '2026-07-10T12:00:00+00');

    -- Encerramento com B, depois das mensagens. Dois UPDATEs de propósito:
    -- trg_service_stamp_status (BEFORE UPDATE OF status) sobrescreve
    -- service_closed_at com clock_timestamp() quando o status entra em closed;
    -- o segundo UPDATE não lista status, então o gatilho não dispara e o
    -- carimbo literal fica. trg_routing_assignment_changed só resolve avisos
    -- (status terminal) e não grava conversation_assignment_events.
    update public.conversations set status = 'closed' where id = '${CV1}';
    update public.conversations
       set service_closed_at = '2026-07-10T12:10:00+00', status_changed_at = '2026-07-10T12:10:00+00'
     where id = '${CV1}';
    -- ORG_2: estado explícito depois das mensagens (nenhum gatilho de insert o muda,
    -- mas o teste lê de volta abaixo em vez de confiar).
    update public.conversations set status = 'claimed' where id = '${CV_ORG2}';
  `);
}, 120_000);

describe("fixture", () => {
  it("o banco guardou o que o cenário precisa (gatilhos não reescreveram)", () => {
    const out = sql(`
      select (select status || '|' || (service_closed_at at time zone 'UTC')::text || '|' || coalesce(assigned_to_user_id::text, '-')
                from public.conversations where id = '${CV1}')
        || '#' ||
             (select status from public.conversations where id = '${CV_ORG2}')
        || '#' ||
             (select count(*)::text from public.conversation_assignment_events where conversation_id = '${CV1}');
    `);
    expect(out.split("\n").pop()).toBe(`closed|2026-07-10 12:10:00|${AGENT_B}#claimed#2`);
  });
});

function asRole(actorId: string): string {
  return `set role authenticated;
    do $c$ begin perform set_config('request.jwt.claims', '{"sub":"${actorId}"}', false); end $c$;`;
}

function rpc<T>(actorId: string, fn: string, org: string): T {
  const out = sql(`
    ${asRole(actorId)}
    select 'ROW:' || public.${fn}('${org}', ${ARGS})::text;
  `);
  return JSON.parse(out.split("\n").pop()!.replace(/^ROW:/, "")) as T;
}

function rpcErro(actorId: string, fn: string, org: string): string {
  try {
    sql(`${asRole(actorId)} select public.${fn}('${org}', ${ARGS});`);
    return "sem erro";
  } catch (e) {
    return String((e as Error).message);
  }
}

type Atendente = Record<string, number | string | null>;

describe("fn_rel_atend_* — cenário §6.2 no banco real", () => {
  it("visão geral: 1 conversa única, recebida, concluída; 1ª resposta é a humana (60s), não a da IA", () => {
    const v = rpc<Record<string, unknown>>(MANAGER, "fn_rel_atend_visao_geral", ORG);
    expect(v).toMatchObject({
      conversas_unicas: 1,
      recebidas: 1,
      concluidas: 1,
      pendentes_agora: 0,
      taxa_conclusao: 1,
      transferencias: 1,
      taxa_transferencia: 1,
      primeira_resposta_media_s: 60,
      primeira_resposta_mediana_s: 60,
    });
    expect(v.por_canal).toEqual([{ canal: "whatsapp", recebidas: 1 }]);
    expect(v.por_hora).toEqual([{ hora: 12, recebidas: 1 }]);
    expect(v.por_dia).toEqual([{ dia: "2026-07-10", recebidas: 1, concluidas: 1 }]);
  });

  it("atendentes: A recebido 1/assumido 1/participação 1/concluído 0; B recebido 0/assumido 1/participação 1/concluído 1", () => {
    const linhas = rpc<Atendente[]>(MANAGER, "fn_rel_atend_atendentes", ORG);
    const a = linhas.find((l) => l.user_id === AGENT_A);
    const b = linhas.find((l) => l.user_id === AGENT_B);
    expect(a).toMatchObject({
      recebidos: 1, assumidos: 1, participacoes: 1, concluidos: 0,
      transferencias_feitas: 1, transferencias_recebidas: 0, mensagens_humanas: 1,
      primeira_resposta_media_s: 60,
    });
    expect(b).toMatchObject({
      recebidos: 0, assumidos: 1, participacoes: 1, concluidos: 1,
      transferencias_feitas: 0, transferencias_recebidas: 1, mensagens_humanas: 1,
      primeira_resposta_media_s: null,
    });
    expect(linhas).toHaveLength(2);
  });

  it("canais: whatsapp com 1 conversa única, 1 recebida, 1 concluída", () => {
    expect(rpc(MANAGER, "fn_rel_atend_canais", ORG)).toEqual([
      {
        canal: "whatsapp", conversas_unicas: 1, recebidas: 1, concluidas: 1, pendentes_agora: 0,
        primeira_resposta_media_s: 60, primeira_resposta_mediana_s: 60,
      },
    ]);
  });

  it("nenhuma saída leva texto de mensagem nem preview", () => {
    const tudo = JSON.stringify([
      rpc(MANAGER, "fn_rel_atend_visao_geral", ORG),
      rpc(MANAGER, "fn_rel_atend_atendentes", ORG),
      rpc(MANAGER, "fn_rel_atend_canais", ORG),
    ]);
    expect(tudo).not.toMatch(/body|preview|texto/);
  });

  it("p_org de OUTRA organização é recusado (42501) — e agent da própria também", () => {
    for (const fn of ["fn_rel_atend_visao_geral", "fn_rel_atend_atendentes", "fn_rel_atend_canais"]) {
      expect(rpcErro(MANAGER_2, fn, ORG)).toMatch(/forbidden/);
      expect(rpcErro(AGENT_A, fn, ORG)).toMatch(/forbidden/);
    }
    // controle: a organização 2 tem dado, e o manager dela o vê
    expect(rpc<Record<string, unknown>>(MANAGER_2, "fn_rel_atend_visao_geral", ORG_2)).toMatchObject({
      recebidas: 1, pendentes_agora: 1,
    });
  });

  it("anon NÃO executa; authenticated executa; ajudantes internos fechados", () => {
    const sig = "(uuid,timestamptz,timestamptz,text,text,uuid,uuid)";
    const out = sql(`
      select string_agg(
        has_function_privilege('anon', f, 'execute')::text || '/' ||
        has_function_privilege('authenticated', f, 'execute')::text, ',' order by f)
      from unnest(array[
        'public.fn_rel_atend_atendentes${sig}',
        'public.fn_rel_atend_canais${sig}',
        'public.fn_rel_atend_visao_geral${sig}',
        'public.fn_rel_atend_escopo(uuid,text,uuid,uuid)',
        'public.fn_rel_atend_autorizar(uuid)'
      ]) f;
    `);
    expect(out.split("\n").pop()).toBe("false/true,false/true,false/true,false/false,false/false");
  });

  it("service_report_suggestions: RLS ligada, authenticated só lê, itens precisa ser array", () => {
    const out = sql(`
      select (select relrowsecurity from pg_class where oid = 'public.service_report_suggestions'::regclass)::text
        || '|' || has_table_privilege('authenticated', 'public.service_report_suggestions', 'select')::text
        || '|' || has_table_privilege('authenticated', 'public.service_report_suggestions', 'insert')::text
        || '|' || has_table_privilege('anon', 'public.service_report_suggestions', 'select')::text;
    `);
    expect(out.split("\n").pop()).toBe("true|true|false|false");
    expect(() =>
      sql(`insert into public.service_report_suggestions (organization_id, periodo_from, periodo_to, itens)
           values ('${ORG}', '${FROM}', '${TO}', '{}'::jsonb);`),
    ).toThrow();
  });
});

/**
 * Migration 9137: resposta do CELULAR (external_device sem autor) conta nos
 * totais e por canal, nunca para atendente; estrelas; notas por conversa_em.
 * Organização própria (namespace c9137…) para não mexer no cenário §6.2.
 */
const ORG_3 = "c9137000-0000-4000-8000-000000000003";
const MANAGER_3 = "c9137000-1111-4000-8000-000000000003";
const S3 = "c9137000-2222-4000-8000-000000000003";
const CT3 = "c9137000-3333-4000-8000-000000000003";
const CV3 = "c9137000-4444-4000-8000-000000000003";

describe("9137 — celular e estrelas", () => {
  beforeAll(() => {
    sql(`
      insert into auth.users (id, email) values ('${MANAGER_3}', 'r9137-manager@invariant.test')
      on conflict do nothing;
      insert into public.organizations (id, slug, legal_name, display_name) values
        ('${ORG_3}', 'r9137-celular', 'R9137 Celular Org', 'R9137 Celular')
      on conflict do nothing;
      insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
        ('${MANAGER_3}', '${ORG_3}', 'manager', now())
      on conflict do nothing;
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, display_name) values
        ('${S3}', '${ORG_3}', 'r9137-s3', '\\x00'::bytea, 'Numero Celular');
      insert into public.contacts (id, organization_id, display_name) values
        ('${CT3}', '${ORG_3}', 'R9137 Contato');
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
        ('${CV3}', '${ORG_3}', '${CT3}', '${S3}', 'open');

      -- cliente 10:00:00; IA 10:00:05 (não conta); campanha pelo aparelho 10:00:20
      -- (não conta); celular 10:02:00 (1ª resposta = 120s).
      insert into public.messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, sent_via, sent_by_user_id, metadata, sent_at) values
        ('${ORG_3}', '${CV3}', '${S3}', '${CT3}', 'text', 'inbound',  'crm',             null, '{}'::jsonb, '2026-07-12T10:00:00+00'),
        ('${ORG_3}', '${CV3}', '${S3}', '${CT3}', 'text', 'outbound', 'ai',              null, '{}'::jsonb, '2026-07-12T10:00:05+00'),
        ('${ORG_3}', '${CV3}', '${S3}', '${CT3}', 'text', 'outbound', 'external_device', null, '{"campaign_id":"c9137000-5555-4000-8000-000000000001"}'::jsonb, '2026-07-12T10:00:20+00'),
        ('${ORG_3}', '${CV3}', '${S3}', '${CT3}', 'text', 'outbound', 'external_device', null, '{}'::jsonb, '2026-07-12T10:02:00+00');

      -- Nota 84 com conversa_em no período (entra); nota 90 avaliada no período
      -- mas com conversa_em FORA dele (não entra: vale a data da conversa).
      insert into public.service_evaluations (organization_id, conversation_id, nota_geral, conversa_em, created_at) values
        ('${ORG_3}', '${CV3}', 84, '2026-07-12T10:02:00+00', '2026-07-12T11:00:00+00'),
        ('${ORG_3}', '${CV3}', 90, '2026-06-01T10:00:00+00', '2026-07-13T11:00:00+00');
    `);
  }, 120_000);

  it("visão geral: conversa respondida só pelo celular tem 1ª resposta (120s), 1 resposta de celular e a nota por conversa_em", () => {
    const v = rpc<Record<string, unknown>>(MANAGER_3, "fn_rel_atend_visao_geral", ORG_3);
    expect(v).toMatchObject({
      recebidas: 1,
      primeira_resposta_media_s: 120,
      primeira_resposta_mediana_s: 120,
      respostas_celular: 1,
    });
    expect(v.avaliacao).toEqual({ nota_media: 84, estrelas: 4, avaliadas: 1 });
  });

  it("atendentes: só a linha Celular (user_id null), com participação 1; nenhum atendente com participação", () => {
    const linhas = rpc<Atendente[]>(MANAGER_3, "fn_rel_atend_atendentes", ORG_3);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({
      user_id: null, origem: "celular", participacoes: 1, mensagens_humanas: 1,
      primeira_resposta_media_s: 120, recebidos: 0, concluidos: 0, estrelas: null,
    });
  });

  it("atendentes do cenário §6.2 ficam como equipe e SEM linha Celular", () => {
    const linhas = rpc<Atendente[]>(MANAGER, "fn_rel_atend_atendentes", ORG);
    expect(linhas.map((l) => l.origem)).toEqual(["equipe", "equipe"]);
    expect(rpc<Record<string, unknown>>(MANAGER, "fn_rel_atend_visao_geral", ORG)).toMatchObject({
      respostas_celular: 0,
      avaliacao: { nota_media: null, estrelas: null, avaliadas: 0 },
    });
  });

  it("canais: a 1ª resposta do canal inclui o celular", () => {
    expect(rpc(MANAGER_3, "fn_rel_atend_canais", ORG_3)).toEqual([
      {
        canal: "whatsapp", conversas_unicas: 1, recebidas: 1, concluidas: 0, pendentes_agora: 1,
        primeira_resposta_media_s: 120, primeira_resposta_mediana_s: 120,
      },
    ]);
  });

  it("regra do celular: IA, campanha, reação e mensagem com autor não são celular", () => {
    const out = sql(`
      select string_agg(x::text, ',') from (values
        (public.fn_rel_atend_msg_celular('outbound', 'external_device', null, 'text', '{}'::jsonb)),
        (public.fn_rel_atend_msg_celular('outbound', 'ai', null, 'text', '{}'::jsonb)),
        (public.fn_rel_atend_msg_celular('outbound', 'external_device', null, 'text', '{"campaign_id":"x"}'::jsonb)),
        (public.fn_rel_atend_msg_celular('outbound', 'external_device', null, 'reaction', '{}'::jsonb)),
        (public.fn_rel_atend_msg_celular('outbound', 'external_device', '${MANAGER_3}', 'text', '{}'::jsonb)),
        (public.fn_rel_atend_msg_celular('inbound', 'external_device', null, 'text', '{}'::jsonb))
      ) t(x);
    `);
    expect(out.split("\n").pop()).toBe("true,false,false,false,false,false");
  });

  it("estrelas: 84 → 4, 90 → 4,5, limites 0 e 5", () => {
    const out = sql(`
      select string_agg(public.fn_rel_atend_estrelas(n)::numeric(3,1)::text, ',' order by o)
      from (values (1, 84::numeric), (2, 90), (3, 0), (4, 100), (5, 110)) t(o, n);
    `);
    expect(out.split("\n").pop()).toBe("4.0,4.5,0.0,5.0,5.0");
  });

  it("service_evaluations.conversa_em existe, com índice; ajudantes novos fechados para anon", () => {
    const out = sql(`
      select (select count(*) from information_schema.columns
               where table_schema = 'public' and table_name = 'service_evaluations' and column_name = 'conversa_em')::text
        || '|' || (to_regclass('public.idx_service_evaluations_org_conversa_em') is not null)::text
        || '|' || has_function_privilege('anon', 'public.fn_rel_atend_msg_celular(text,text,uuid,text,jsonb)', 'execute')::text
        || '|' || has_function_privilege('anon', 'public.fn_rel_atend_estrelas(numeric)', 'execute')::text
        || '|' || has_function_privilege('authenticated', 'public.fn_rel_atend_avaliacoes(uuid,timestamptz,timestamptz,text,uuid,uuid,boolean)', 'execute')::text;
    `);
    expect(out.split("\n").pop()).toBe("1|true|false|false|false");
  });
});

/** 9137: humano responde primeiro, celular depois → a 1ª resposta é do atendente. */
const ORG_4 = "c9137000-0000-4000-8000-000000000004";
const AGENT_4 = "c9137000-1111-4000-8000-000000000004";
const S4 = "c9137000-2222-4000-8000-000000000004";
const CT4 = "c9137000-3333-4000-8000-000000000004";
const CV4 = "c9137000-4444-4000-8000-000000000004";

describe("9137 — humano antes do celular", () => {
  beforeAll(() => {
    sql(`
      insert into auth.users (id, email) values ('${AGENT_4}', 'r9137-agent-4@invariant.test')
      on conflict do nothing;
      insert into public.organizations (id, slug, legal_name, display_name) values
        ('${ORG_4}', 'r9137-humano-antes', 'R9137 Humano Org', 'R9137 Humano')
      on conflict do nothing;
      insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
        ('${AGENT_4}', '${ORG_4}', 'agent', now())
      on conflict do nothing;
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted, display_name) values
        ('${S4}', '${ORG_4}', 'r9137-s4', '\\x00'::bytea, 'Numero Quatro');
      insert into public.contacts (id, organization_id, display_name) values
        ('${CT4}', '${ORG_4}', 'R9137 Contato 4');
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
        ('${CV4}', '${ORG_4}', '${CT4}', '${S4}', 'open');
      insert into public.messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, sent_via, sent_by_user_id, metadata, sent_at) values
        ('${ORG_4}', '${CV4}', '${S4}', '${CT4}', 'text', 'inbound',  'crm',             null,         '{}'::jsonb, '2026-07-14T09:00:00+00'),
        ('${ORG_4}', '${CV4}', '${S4}', '${CT4}', 'text', 'outbound', 'user',            '${AGENT_4}', '{}'::jsonb, '2026-07-14T09:00:30+00'),
        ('${ORG_4}', '${CV4}', '${S4}', '${CT4}', 'text', 'outbound', 'external_device', null,         '{}'::jsonb, '2026-07-14T09:05:00+00');
    `);
  }, 120_000);

  it("fn_rel_atend_primeiras: respondente é o atendente, via_celular false, 30s", () => {
    const out = sql(`
      select coalesce(respondente::text, '-') || '|' || via_celular::text || '|'
             || extract(epoch from (resposta - chegada))::int::text
      from public.fn_rel_atend_primeiras('${ORG_4}', '${FROM}', '${TO}', null, null, null);
    `);
    expect(out.split("\n").pop()).toBe(`${AGENT_4}|false|30`);
  });
});
