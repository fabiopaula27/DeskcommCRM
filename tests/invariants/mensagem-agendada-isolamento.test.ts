import { beforeAll, describe, expect, it } from "vitest";

import { countAs, sql, writeCountAs } from "./gov-helpers";

/**
 * ISOLAMENTO DE `scheduled_messages` ENTRE ORGANIZAÇÕES (migration 9144).
 *
 * A mensagem agendada guarda texto livre para o cliente e o caminho do anexo no
 * bucket privado. Para `authenticated`, a única barreira é a policy
 * `tenant_isolation_scheduled_messages_all`: usuário de A não lê, não cancela e
 * não agenda na organização B. Também prova o CHECK de status, o teto de 1000
 * caracteres e o índice parcial da varredura do cron.
 */

const ORG_A = "9144aaaa-0000-4000-8000-000000000001";
const ORG_B = "9144bbbb-0000-4000-8000-000000000002";
const USER_A = "9144aaaa-1111-4000-8000-000000000001";
const USER_B = "9144bbbb-1111-4000-8000-000000000002";
const SESS_A = "9144aaaa-2222-4000-8000-000000000001";
const SESS_B = "9144bbbb-2222-4000-8000-000000000002";
const CT_A = "9144aaaa-3333-4000-8000-000000000001";
const CT_B = "9144bbbb-3333-4000-8000-000000000002";
const CONV_A = "9144aaaa-4444-4000-8000-000000000001";
const CONV_B = "9144bbbb-4444-4000-8000-000000000002";
const AG_A = "9144aaaa-5555-4000-8000-000000000001";
const AG_B = "9144bbbb-5555-4000-8000-000000000002";

function semear(org: string, user: string, sess: string, ct: string, conv: string, ag: string, tag: string): string {
  return `
    insert into auth.users (id, email) values ('${user}', 'agendada-${tag}@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${org}', 'agendada-inv-${tag}', 'Agendada Inv ${tag}', 'AG ${tag}')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${user}', '${org}', 'agent', now())
      on conflict do nothing;
    do $s$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${sess}', '${org}', 'agendada-inv-${tag}', '\\x00'::bytea);
    exception when unique_violation then null; end $s$;
    insert into public.contacts (id, organization_id, display_name)
      values ('${ct}', '${org}', 'Agendada Contact ${tag}')
      on conflict (id) do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id)
      values ('${conv}', '${org}', '${ct}', '${sess}')
      on conflict (id) do nothing;
    insert into public.scheduled_messages (id, organization_id, conversation_id, contact_id, created_by, body, send_at)
      values ('${ag}', '${org}', '${conv}', '${ct}', '${user}', 'lembrete ${tag}', now() + interval '1 day')
      on conflict (id) do nothing;
  `;
}

beforeAll(() => {
  sql(
    semear(ORG_A, USER_A, SESS_A, CT_A, CONV_A, AG_A, "a") +
      semear(ORG_B, USER_B, SESS_B, CT_B, CONV_B, AG_B, "b"),
  );
});

describe("RLS de scheduled_messages", () => {
  it("controle positivo: cada usuário lê a agendada da PRÓPRIA organização", () => {
    expect(countAs(USER_A, `select count(*) from public.scheduled_messages where organization_id = '${ORG_A}';`)).toBe(1);
    expect(countAs(USER_B, `select count(*) from public.scheduled_messages where organization_id = '${ORG_B}';`)).toBe(1);
  });

  it("usuário de A não lê nada de B, e o de B nada de A", () => {
    expect(countAs(USER_A, `select count(*) from public.scheduled_messages where organization_id = '${ORG_B}';`)).toBe(0);
    expect(countAs(USER_B, `select count(*) from public.scheduled_messages where organization_id = '${ORG_A}';`)).toBe(0);
  });

  it("a sessão só LÊ: nem na própria organização ela agenda, altera ou apaga pela REST", () => {
    const comandos = [
      `update public.scheduled_messages set status = 'scheduled' where id = '${AG_A}'`,
      `update public.scheduled_messages set created_by = '${USER_B}' where id = '${AG_A}'`,
      `insert into public.scheduled_messages (organization_id, conversation_id, contact_id, body, send_at)
         values ('${ORG_A}', '${CONV_A}', '${CT_A}', 'direto', now() - interval '1 hour')`,
      `delete from public.scheduled_messages where id = '${AG_A}'`,
      `update public.scheduled_messages set status = 'cancelled' where id = '${AG_B}'`,
    ];
    for (const comando of comandos) {
      expect(() => writeCountAs(USER_A, comando), comando).toThrow(/permission denied/);
    }
    expect(sql(`select status from public.scheduled_messages where id = '${AG_A}';`).trim()).toContain("scheduled");
    expect(sql(`select status from public.scheduled_messages where id = '${AG_B}';`).trim()).toContain("scheduled");
  });
});

describe("schema de scheduled_messages", () => {
  it("status fora do vocabulário e texto acima de 1000 são recusados", () => {
    expect(() =>
      sql(`update public.scheduled_messages set status = 'whatever' where id = '${AG_B}';`),
    ).toThrow();
    expect(() =>
      sql(`update public.scheduled_messages set body = repeat('x', 1001) where id = '${AG_B}';`),
    ).toThrow();
  });

  it("o índice parcial da varredura existe e a Central aceita o kind de falha", () => {
    expect(sql(`select (to_regclass('public.idx_scheduled_messages_vencidas') is not null)::text;`).trim()).toContain("true");
    sql(`insert into public.agent_inbox_items (organization_id, kind, severity, title, ref_kind, ref_id)
           values ('${ORG_A}', 'scheduled_message_failed', 'warn', 'probe', 'conversation', '${CONV_A}');`);
  });

  it("o anexo só pode apontar para a pasta da conversa desta linha, desta organização", () => {
    for (const caminho of [
      `${ORG_A}/${CONV_A}/out-x.pdf`,
      `${ORG_B}/${CONV_A}/../${CONV_B}/out-x.pdf`,
      `${ORG_B}/${CONV_B}/../../${ORG_A}/x.pdf`,
      `${ORG_B}/${CONV_B}/a\\b.pdf`,
    ]) {
      expect(
        () =>
          sql(`update public.scheduled_messages set attachment_path = '${caminho}', attachment_mime = 'application/pdf'
                 where id = '${AG_B}';`),
        caminho,
      ).toThrow(/scheduled_messages_anexo_da_conversa/);
    }
    // controle: o caminho certo passa
    sql(`update public.scheduled_messages set attachment_path = '${ORG_B}/${CONV_B}/out-ok.pdf', attachment_mime = 'application/pdf'
           where id = '${AG_B}';`);
    sql(`update public.scheduled_messages set attachment_path = null, attachment_mime = null where id = '${AG_B}';`);
  });

  it("anon não alcança a tabela", () => {
    expect(() => sql(`set role anon; select count(*) from public.scheduled_messages;`)).toThrow();
  });
});

describe("cascata LGPD alcança as mensagens agendadas (9144)", () => {
  it("cancela a pendente, apaga texto e anexo, e devolve o caminho do anexo em media_paths", () => {
    const AG_ANEXO = "9144bbbb-5555-4000-8000-000000000003";
    const caminho = `${ORG_B}/${CONV_B}/out-lgpd.pdf`;
    sql(`insert into public.scheduled_messages
           (id, organization_id, conversation_id, contact_id, created_by, body, send_at, attachment_path, attachment_mime)
         values ('${AG_ANEXO}', '${ORG_B}', '${CONV_B}', '${CT_B}', '${USER_B}', 'texto do titular',
                 now() + interval '2 days', '${caminho}', 'application/pdf')
         on conflict (id) do nothing;
         update public.scheduled_messages set status = 'scheduled' where id = '${AG_B}';`);
    const r = sql(
      `select (public.fn_lgpd_cascade_redact_contact('${ORG_B}', '${CT_B}', null) -> 'media_paths')::text;`,
    );
    expect(r).toContain(caminho);
    const linhas = sql(
      `select string_agg(status || '|' || body || '|' || coalesce(attachment_path, 'null'), ',' order by id)
         from public.scheduled_messages where contact_id = '${CT_B}';`,
    ).trim();
    expect(linhas).not.toContain("texto do titular");
    expect(linhas).not.toContain("scheduled|");
    expect(linhas).toContain("cancelled|[mensagem anonimizada]|null");
  });
});
