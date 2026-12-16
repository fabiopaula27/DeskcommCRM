/**
 * NÚMERO PRINCIPAL (migration 9126) — `fn_transferir_servicos_do_canal` move as
 * referências da conexão ARQUIVADA para a nova, sem vazar entre organizações.
 *
 * O que está sob medida:
 *   - FK simples e composta (organization_id, channel_session_id) seguem para a nova;
 *   - configuração 1-por-conexão (`channel_knobs`, PK (org, conexão)): a da antiga
 *     VENCE e a padrão da nova some — nenhuma fica duplicada;
 *   - conversa que colidiria (`uniq_conversations_1to1_per_contact_session`) fica na
 *     antiga, e a função não aborta;
 *   - jsonb das automações (`actions[*].config.channel_session_id`);
 *   - selo principal passa para a nova;
 *   - org B intocada; recusa `canal_de_outra_org` e `origem_nao_arquivada`.
 *
 * Roda só no CI e em `pnpm test:db` (precisa de Postgres).
 */
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const DONO = randomUUID();
const ORG_A = randomUUID();
const ORG_B = randomUUID();
const X = randomUUID(); // A, arquivada (antiga)
const Y = randomUUID(); // A, nova
const Y2 = randomUUID(); // A, outra ativa
const Z = randomUUID(); // B, arquivada
const W = randomUUID(); // B, ativa
const C1 = randomUUID();
const C2 = randomUUID();
const CB = randomUUID();
const CONV_SO_X = randomUUID();
const CONV_C2_X = randomUUID();
const CONV_C2_Y = randomUUID();
const CONV_B = randomUUID();
const TIPO = randomUUID();
const REGRA = randomUUID();
const SUFIXO = Date.now();

function erroDe(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    const err = e as { stderr?: Buffer | string; message?: string };
    return String(err.stderr ?? "") + String(err.message ?? "");
  }
  throw new Error("a chamada passou — a recusa não existe neste banco");
}

function valor(q: string): string {
  return lastLine(sql(q)).trim();
}

function sessao(id: string, org: string, nome: string, extra: string): string {
  return `insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted${extra ? ", archived_at, is_principal" : ""})
    values ('${id}', '${org}', '${nome}-${SUFIXO}', '\\x00'::bytea${extra});`;
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${DONO}', 'principal-9126-${SUFIXO}@invariant.test') on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'principal-a-${SUFIXO}', 'A', 'A'),
      ('${ORG_B}', 'principal-b-${SUFIXO}', 'B', 'B');
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${DONO}', '${ORG_A}', 'admin', now());
    ${sessao(X, ORG_A, "p9126-x", ", now(), true")}
    ${sessao(Y, ORG_A, "p9126-y", "")}
    ${sessao(Y2, ORG_A, "p9126-y2", "")}
    ${sessao(Z, ORG_B, "p9126-z", ", now(), false")}
    ${sessao(W, ORG_B, "p9126-w", "")}
    insert into public.contacts (id, organization_id, display_name) values
      ('${C1}', '${ORG_A}', 'C1'), ('${C2}', '${ORG_A}', 'C2'), ('${CB}', '${ORG_B}', 'CB');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONV_SO_X}', '${ORG_A}', '${C1}', '${X}', 'open'),
      ('${CONV_C2_X}', '${ORG_A}', '${C2}', '${X}', 'open'),
      ('${CONV_C2_Y}', '${ORG_A}', '${C2}', '${Y}', 'open'),
      ('${CONV_B}', '${ORG_B}', '${CB}', '${Z}', 'open');
    insert into public.channel_knobs (organization_id, channel_session_id, throttle_ms) values
      ('${ORG_A}', '${X}', 4321), ('${ORG_A}', '${Y}', null), ('${ORG_B}', '${Z}', 999);
    insert into public.calendar_event_types
      (id, organization_id, name, slug, duration_minutes, default_owner_user_id, reminder_channel_session_id)
      values ('${TIPO}', '${ORG_A}', 'Tipo 9126', 'tipo-9126-${SUFIXO}', 30, '${DONO}', '${X}');
    insert into public.config_aviso_de_agendamento (organization_id, usa_numero_do_aviso_de_caso, channel_session_id, telefone_destino, ligado)
      values ('${ORG_A}', false, '${X}', '5516999990000', true);
    insert into public.automation_rules (id, organization_id, name, trigger_event, actions) values
      ('${REGRA}', '${ORG_A}', 'r9126', 'lead.created',
       jsonb_build_array(jsonb_build_object('type', 'send_whatsapp_message',
         'config', jsonb_build_object('channel_session_id', '${X}', 'template', 'oi'))));
  `);
});

describe("9126 · fn_transferir_servicos_do_canal", () => {
  it("recusa misturar organizações (canal_de_outra_org) e não muda nada", () => {
    const erro = erroDe(() => sql(`select public.fn_transferir_servicos_do_canal('${ORG_B}', '${X}', '${W}');`));
    expect(erro).toContain("canal_de_outra_org");
    expect(valor(`select channel_session_id from public.conversations where id = '${CONV_SO_X}'`)).toBe(X);
  });

  it("recusa origem ativa (origem_nao_arquivada)", () => {
    const erro = erroDe(() => sql(`select public.fn_transferir_servicos_do_canal('${ORG_A}', '${Y2}', '${Y}');`));
    expect(erro).toContain("origem_nao_arquivada");
  });

  it("recusa destino arquivado e o mesmo canal", () => {
    expect(erroDe(() => sql(`select public.fn_transferir_servicos_do_canal('${ORG_A}', '${X}', '${X}');`))).toContain(
      "mesmo_canal",
    );
  });

  it("⭐ transfere: referências na nova, antiga vence no 1-por-conexão, colisão fica na antiga", () => {
    const saida = valor(`select public.fn_transferir_servicos_do_canal('${ORG_A}', '${X}', '${Y}')::text;`);
    const contagens = JSON.parse(saida) as Record<string, number>;
    expect(contagens["conversations.channel_session_id"]).toBe(1);
    expect(contagens["automation_rules.actions"]).toBe(1);

    // conversa sem colisão segue; a que colidiria fica na antiga
    expect(valor(`select channel_session_id from public.conversations where id = '${CONV_SO_X}'`)).toBe(Y);
    expect(valor(`select channel_session_id from public.conversations where id = '${CONV_C2_X}'`)).toBe(X);
    expect(valor(`select channel_session_id from public.conversations where id = '${CONV_C2_Y}'`)).toBe(Y);

    // knob: a da antiga venceu, e só há uma linha na nova
    expect(valor(`select count(*) from public.channel_knobs where channel_session_id = '${Y}'`)).toBe("1");
    expect(valor(`select throttle_ms from public.channel_knobs where channel_session_id = '${Y}'`)).toBe("4321");
    expect(valor(`select count(*) from public.channel_knobs where channel_session_id = '${X}'`)).toBe("0");

    // FK composta (lembrete da agenda) e FK simples (aviso de agendamento)
    expect(valor(`select reminder_channel_session_id from public.calendar_event_types where id = '${TIPO}'`)).toBe(Y);
    expect(valor(`select channel_session_id from public.config_aviso_de_agendamento where organization_id = '${ORG_A}'`)).toBe(Y);

    // jsonb das automações
    expect(
      valor(`select actions->0->'config'->>'channel_session_id' from public.automation_rules where id = '${REGRA}'`),
    ).toBe(Y);

    // selo principal herdado
    expect(valor(`select is_principal from public.channel_sessions where id = '${Y}'`)).toBe("t");
    expect(valor(`select is_principal from public.channel_sessions where id = '${X}'`)).toBe("f");
  });

  it("org B intocada", () => {
    expect(valor(`select channel_session_id from public.conversations where id = '${CONV_B}'`)).toBe(Z);
    expect(valor(`select throttle_ms from public.channel_knobs where channel_session_id = '${Z}'`)).toBe("999");
  });

  it("segunda chamada não acha nada para mover além da colisão", () => {
    const saida = valor(`select public.fn_transferir_servicos_do_canal('${ORG_A}', '${X}', '${Y}')::text;`);
    expect(JSON.parse(saida)).toEqual({});
  });

  it("anon e authenticated não executam a função", () => {
    const sig = "public.fn_transferir_servicos_do_canal(uuid, uuid, uuid)";
    expect(valor(`select has_function_privilege('anon', '${sig}', 'EXECUTE')`)).toBe("f");
    expect(valor(`select has_function_privilege('authenticated', '${sig}', 'EXECUTE')`)).toBe("f");
    expect(valor(`select has_function_privilege('service_role', '${sig}', 'EXECUTE')`)).toBe("t");
  });
});
