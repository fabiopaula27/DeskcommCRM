/**
 * O backfill de nascimentos (`lib/conversoes/nascimentos-nao-enviados.ts`) roda
 * com o admin client — sem RLS. Esta prova monta DUAS organizações no banco de
 * verdade, cada uma com um negócio rastreado nascido numa etapa com regra, e
 * confere que a listagem de uma nunca devolve o negócio da outra.
 *
 * A função fala a API encadeada do supabase-js; aqui ela recebe um adaptador
 * que traduz só o que ela usa (select/eq/in/gte/lte/order/range) para SQL e
 * roda no Postgres do teste (`sql` de gov-helpers), como o PostgREST faria.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { listarNascimentosNaoEnviados } from "@/lib/conversoes/nascimentos-nao-enviados";

import { sql } from "./gov-helpers";

const ORG_A = "dddddddd-0000-4000-8000-00000000000a";
const ORG_B = "dddddddd-0000-4000-8000-00000000000b";
const ids = (org: "a" | "b") => ({
  pipeline: `dddddddd-5555-4000-8000-00000000000${org}`,
  stage: `dddddddd-5556-4000-8000-00000000000${org}`,
  contato: `dddddddd-3333-4000-8000-00000000000${org}`,
  lead: `dddddddd-6666-4000-8000-00000000000${org}`,
  org: org === "a" ? ORG_A : ORG_B,
});

const lit = (v: unknown) =>
  v === null ? "null" : typeof v === "number" || typeof v === "boolean" ? String(v) : `'${String(v).replace(/'/g, "''")}'`;

/** `a, b:expr->>x` → `a, (expr->>'x') as b`. Sem embed (a listagem não usa). */
function colunas(sel: string): string {
  return sel
    .split(",")
    .map((c) => c.trim())
    .map((c) => {
      const i = c.indexOf(":");
      // `source_metadata->>ad_platform` (PostgREST) → `source_metadata->>'ad_platform'` (SQL).
      return i > 0
        ? `(${c.slice(i + 1).replace(/->>(\w+)$/, "->>'$1'")}) as "${c.slice(0, i)}"`
        : `"${c}"`;
    })
    .join(", ");
}

function clienteDoBanco() {
  return {
    from(tabela: string) {
      let sel = "*";
      const onde: string[] = [];
      const ordem: string[] = [];
      let faixa: [number, number] | null = null;
      const rodar = () => {
        const q =
          `select coalesce(json_agg(t), '[]'::json) from (select ${colunas(sel)} from public.${tabela}` +
          (onde.length ? ` where ${onde.join(" and ")}` : "") +
          (ordem.length ? ` order by ${ordem.join(", ")}` : "") +
          (faixa ? ` offset ${faixa[0]} limit ${faixa[1] - faixa[0] + 1}` : "") +
          `) t;`;
        return { data: JSON.parse(sql(q)) as unknown[], error: null };
      };
      const q = {
        select: (s: string) => ((sel = s), q),
        eq: (c: string, v: unknown) => (onde.push(`"${c}" = ${lit(v)}`), q),
        gte: (c: string, v: unknown) => (onde.push(`"${c}" >= ${lit(v)}`), q),
        lte: (c: string, v: unknown) => (onde.push(`"${c}" <= ${lit(v)}`), q),
        in: (c: string, vs: unknown[]) =>
          (onde.push(vs.length ? `"${c}"::text in (${vs.map(lit).join(", ")})` : "false"), q),
        order: (c: string, o?: { ascending?: boolean }) => (ordem.push(`"${c}" ${o?.ascending === false ? "desc" : "asc"}`), q),
        range: async (de: number, ate: number) => ((faixa = [de, ate]), rodar()),
        then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) => {
          try {
            return Promise.resolve(ok(rodar()));
          } catch (e) {
            return erro ? Promise.resolve(erro(e)) : Promise.reject(e);
          }
        },
      };
      return q;
    },
  };
}

beforeAll(() => {
  for (const o of ["a", "b"] as const) {
    const x = ids(o);
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${x.org}', 'nasc-inv-${o}', 'Nasc Inv ${o}', 'Nasc ${o}') on conflict do nothing;
      insert into public.crm_pipelines (id, organization_id, name, slug)
        values ('${x.pipeline}', '${x.org}', 'Nasc ${o}', 'nasc-${o}') on conflict do nothing;
      insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
        values ('${x.stage}', '${x.org}', '${x.pipeline}', 'Orçamento', 'orcamento', 1000) on conflict do nothing;
      insert into public.contacts (id, organization_id, display_name, source_metadata)
        values ('${x.contato}', '${x.org}', 'Nasc ${o}', '{"ad_platform":"meta_ads"}'::jsonb) on conflict do nothing;
      insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id)
        values ('${x.lead}', '${x.org}', '${x.pipeline}', '${x.stage}', 'Nasc ${o}', '${x.contato}') on conflict do nothing;
      insert into public.meta_ads_conversion_rules (organization_id, stage_id, event_name, meta_event, enabled, configured_at)
        select '${x.org}', '${x.stage}', 'MetaEtapa:${x.stage}', 'InitiateCheckout', true, now() - interval '2 days'
        where not exists (select 1 from public.meta_ads_conversion_rules where organization_id = '${x.org}' and stage_id = '${x.stage}');
      insert into public.event_log (organization_id, event_type, entity_kind, entity_id, payload, status, created_at)
        select '${x.org}', 'lead.created', 'crm_lead', '${x.lead}', jsonb_build_object('stage_id', '${x.stage}'), 'done', now() - interval '1 hour'
        where not exists (select 1 from public.event_log where organization_id = '${x.org}' and entity_id = '${x.lead}' and event_type = 'lead.created');
      delete from public.ad_conversion_dispatches where organization_id = '${x.org}' and lead_id = '${x.lead}';
    `);
  }
});

describe("backfill de nascimentos: isolamento entre organizações", () => {
  const periodo = () => ({ from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 60_000) });

  it("cada organização lista só o próprio negócio, com a própria etapa", async () => {
    const a = await listarNascimentosNaoEnviados(clienteDoBanco() as never, ORG_A, periodo());
    const b = await listarNascimentosNaoEnviados(clienteDoBanco() as never, ORG_B, periodo());
    expect(a.map((n) => [n.leadId, n.stageId])).toEqual([[ids("a").lead, ids("a").stage]]);
    expect(b.map((n) => [n.leadId, n.stageId])).toEqual([[ids("b").lead, ids("b").stage]]);
  });

  it("linha no livro-razão de UMA organização não esconde o negócio da outra", async () => {
    const x = ids("a");
    sql(`insert into public.ad_conversion_dispatches (organization_id, lead_id, platform, event_name, status, reason)
         values ('${x.org}', '${x.lead}', 'meta_ads', 'MetaEtapa:${x.stage}', 'sent', null)
         on conflict (organization_id, lead_id, event_name) do update set status = 'sent';`);
    try {
      expect(await listarNascimentosNaoEnviados(clienteDoBanco() as never, ORG_A, periodo())).toEqual([]);
      expect((await listarNascimentosNaoEnviados(clienteDoBanco() as never, ORG_B, periodo())).map((n) => n.leadId)).toEqual([
        ids("b").lead,
      ]);
    } finally {
      sql(`delete from public.ad_conversion_dispatches where organization_id = '${x.org}' and lead_id = '${x.lead}';`);
    }
  });
});
