import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * REUNIÃO EM GRUPO (migration 9120): um agendamento por contato, ligados por um
 * grupo. Só a linha principal vai ao Google — as extras nascem com
 * `google_publish_disabled` e a coluna gerada `needs_google_push` as ignora.
 */

const pool = new pg.Pool({
  connectionString:
    process.env.TEST_DATABASE_URL ??
    `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
});
const tenant = () => ({ org: randomUUID(), manager: randomUUID(), agent: randomUUID() });
const A = tenant();
const B = tenant();
let slot = 0;

beforeAll(async () => {
  for (const t of [A, B]) {
    await pool.query(
      "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Grupo fictício','Grupo fictício')",
      [t.org],
    );
    for (const role of ["manager", "agent"] as const) {
      await pool.query("insert into auth.users(id,email) values($1,$2)", [t[role], `${t[role]}@example.test`]);
      await pool.query(
        "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,$3,now())",
        [t.org, t[role], role],
      );
    }
  }
});
afterAll(() => pool.end());

async function contato(org = A.org) {
  const id = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,'Contato fictício')", [id, org]);
  return id;
}
async function principal(org = A.org, owner = A.manager, local = "in_person") {
  const c = await contato(org);
  slot += 1;
  const start = new Date(Date.UTC(2031, 0, 1, 8 + slot)).toISOString();
  const end = new Date(Date.UTC(2031, 0, 1, 8 + slot, 30)).toISOString();
  const { rows } = await pool.query(
    "insert into calendar_appointments(organization_id,title,starts_at,ends_at,status,owner_user_id,contact_id,notes,location_kind) values($1,'Reunião fictícia',$2,$3,'confirmed',$4,$5,'obs',$6) returning id",
    [org, start, end, owner, c, local],
  );
  return { id: rows[0].id as string, contact: c };
}
function criar(org: string, actor: string, primary: string, extras: string[], users: string[]) {
  return pool.query(
    "select fn_calendar_meeting_group_create($1,$2,$3,$4::uuid[],$5::uuid[]) r",
    [org, actor, primary, extras, users],
  );
}

describe("reunião em grupo", () => {
  it("cria grupo com 2 contatos extras e 1 usuário", async () => {
    const p = await principal();
    const extras = [await contato(), await contato()];
    const { rows } = await criar(A.org, A.manager, p.id, extras, [A.agent]);
    const r = rows[0].r as { group_id: string; appointment_ids: string[] };
    expect(r.appointment_ids).toHaveLength(3);
    const linhas = await pool.query(
      "select id,contact_id,google_publish_disabled,needs_google_push,starts_at,owner_user_id,title from calendar_appointments where meeting_group_id=$1 order by google_publish_disabled",
      [r.group_id],
    );
    expect(linhas.rows).toHaveLength(3);
    expect(linhas.rows.filter((l) => l.google_publish_disabled)).toHaveLength(2);
    for (const l of linhas.rows.filter((l) => l.google_publish_disabled)) {
      expect(l.needs_google_push).toBe(false);
      expect(l.title).toBe("Reunião fictícia");
      expect(l.owner_user_id).toBe(A.manager);
    }
    expect(linhas.rows[0].id).toBe(p.id);
    const cand = await pool.query(
      "select id from calendar_service_google_candidates where id = any($1::uuid[])",
      [r.appointment_ids],
    );
    expect(cand.rows.map((x) => x.id)).toEqual([p.id]);
    const users = await pool.query("select user_id from calendar_meeting_group_users where group_id=$1", [r.group_id]);
    expect(users.rows.map((u) => u.user_id)).toEqual([A.agent]);
  });

  it("Meet: extra não fica 'pending'; herda o link quando a principal fica pronta", async () => {
    const p = await principal(A.org, A.manager, "google_meet");
    const { rows } = await criar(A.org, A.manager, p.id, [await contato()], []);
    const g = rows[0].r.group_id as string;
    const extra = async () =>
      (await pool.query(
        "select meeting_state,meeting_url,meeting_request_id,meeting_next_attempt_at from calendar_appointments where meeting_group_id=$1 and google_publish_disabled",
        [g],
      )).rows[0];
    expect((await pool.query("select meeting_state from calendar_appointments where id=$1", [p.id])).rows[0].meeting_state).toBe("pending");
    expect(await extra()).toMatchObject({ meeting_state: "not_requested", meeting_url: null, meeting_request_id: null, meeting_next_attempt_at: null });
    // edição comum da extra não a joga no pipeline do Meet
    await pool.query("update calendar_appointments set notes='x' where meeting_group_id=$1 and google_publish_disabled", [g]);
    expect((await extra()).meeting_state).toBe("not_requested");
    await pool.query(
      "update calendar_appointments set meeting_state='ready',meeting_url='https://meet.google.com/abc-defg-hij',meeting_ready_at=now() where id=$1",
      [p.id],
    );
    expect(await extra()).toMatchObject({ meeting_state: "ready", meeting_url: "https://meet.google.com/abc-defg-hij" });
  });

  it("apagar a principal apaga as extras do grupo", async () => {
    const p = await principal();
    const { rows } = await criar(A.org, A.manager, p.id, [await contato(), await contato()], []);
    const ids = rows[0].r.appointment_ids as string[];
    await pool.query("delete from calendar_appointments where id=$1", [p.id]);
    const sobra = await pool.query("select id from calendar_appointments where id = any($1::uuid[])", [ids]);
    expect(sobra.rows).toEqual([]);
  });

  it("recusa contato repetido", async () => {
    const p = await principal();
    const c = await contato();
    await expect(criar(A.org, A.manager, p.id, [c, c], [])).rejects.toMatchObject({
      code: "22023",
      message: "meeting_group_invalid",
    });
    await expect(criar(A.org, A.manager, p.id, [p.contact], [])).rejects.toMatchObject({ code: "22023" });
  });

  it("recusa usuário de outra org", async () => {
    const p = await principal();
    await expect(criar(A.org, A.manager, p.id, [], [B.agent])).rejects.toMatchObject({
      code: "22023",
      message: "meeting_group_invalid",
    });
    await expect(criar(A.org, A.manager, p.id, [await contato(B.org)], [])).rejects.toMatchObject({ code: "22023" });
  });

  it("isolamento: org B não lê calendar_meeting_groups nem _users da org A", async () => {
    const p = await principal();
    const { rows } = await criar(A.org, A.manager, p.id, [await contato()], [A.agent]);
    const g = rows[0].r.group_id as string;
    async function como(user: string, sql: string) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("set local role authenticated");
        await c.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: user, role: "authenticated" }),
        ]);
        const res = await c.query(sql, [g]);
        await c.query("rollback");
        return res.rows.length;
      } finally {
        c.release();
      }
    }
    expect(await como(A.agent, "select 1 from calendar_meeting_groups where id=$1")).toBe(1);
    expect(await como(B.manager, "select 1 from calendar_meeting_groups where id=$1")).toBe(0);
    expect(await como(A.agent, "select 1 from calendar_meeting_group_users where group_id=$1")).toBe(1);
    expect(await como(B.manager, "select 1 from calendar_meeting_group_users where group_id=$1")).toBe(0);
  });

  it("telefone do atendente (whatsapp_e164, coluna já existente) recusa '1699'", async () => {
    await expect(
      pool.query("update user_organizations set whatsapp_e164='1699' where organization_id=$1 and user_id=$2", [
        A.org,
        A.agent,
      ]),
    ).rejects.toMatchObject({ code: "23514" });
    await pool.query("update user_organizations set whatsapp_e164='+5516999990000' where organization_id=$1 and user_id=$2", [
      A.org,
      A.agent,
    ]);
  });

  it("anon não executa fn_calendar_meeting_group_create", async () => {
    const { rows } = await pool.query(
      "select has_function_privilege('anon','public.fn_calendar_meeting_group_create(uuid,uuid,uuid,uuid[],uuid[])','execute') anon, has_function_privilege('authenticated','public.fn_calendar_meeting_group_create(uuid,uuid,uuid,uuid[],uuid[])','execute') auth",
    );
    expect(rows[0]).toEqual({ anon: false, auth: false });
  });
});
