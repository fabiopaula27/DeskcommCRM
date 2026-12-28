/**
 * "Verificar envio": os leads rastreados de cada plataforma repartidos em
 * motivos que SOMAM o total — e o total é o do Rastreador.
 */
import { describe, expect, it } from "vitest";

import { lerVerificacao, repartirVerificacao, type ContatoRastreado } from "@/lib/conversoes/verificacao";
import { resumirRastreador } from "@/lib/relatorios/rastreador";

const contatos: ContatoRastreado[] = [
  { id: "c1", name: "Ana", created_at: "2026-12-02T10:00:00Z", ad_platform: "meta_ads" },
  { id: "c2", name: "Bia", created_at: "2026-12-02T10:00:00Z", ad_platform: "meta_ads" },
  { id: "c3", name: "Caio", created_at: "2026-12-03T10:00:00Z", ad_platform: "meta_ads" },
  { id: "c4", name: "Duda", created_at: "2026-12-03T10:00:00Z", ad_platform: "meta_ads" },
  { id: "c5", name: "Eva", created_at: "2026-12-04T10:00:00Z", ad_platform: "meta_ads" },
  { id: "c6", name: "Gil", created_at: "2026-12-04T10:00:00Z", ad_platform: "google_ads" },
  { id: "c7", name: "Sem", created_at: "2026-12-04T10:00:00Z", ad_platform: null },
];
const leads = [
  { id: "l1", contact_id: "c1", title: "Negócio Ana" },
  { id: "l1b", contact_id: "c1", title: "Outro da Ana" },
  { id: "l2", contact_id: "c2", title: "Negócio Bia" },
  { id: "l3", contact_id: "c3", title: "Negócio Caio" },
  { id: "l4", contact_id: "c4", title: "Negócio Duda" },
  { id: "l6", contact_id: "c6", title: "Negócio Gil" },
];
const envios = [
  { lead_id: "l1", platform: "meta_ads", status: "skipped", reason: "sem_atribuicao" },
  { lead_id: "l1b", platform: "meta_ads", status: "sent", reason: null },
  { lead_id: "l2", platform: "meta_ads", status: "error", reason: "recusado_pela_plataforma" },
  { lead_id: "l3", platform: "meta_ads", status: "skipped", reason: "anterior_a_configuracao" },
  // Envio do Google para lead que veio da Meta não conta como "enviado" na Meta.
  { lead_id: "l4", platform: "google_ads", status: "sent", reason: null },
  { lead_id: "l6", platform: "google_ads", status: "skipped", reason: "sem_valor" },
];

describe("repartição do Verificar envio", () => {
  const v = repartirVerificacao({ contatos, leads, envios });
  const totais = (p: "meta_ads" | "google_ads") =>
    Object.fromEntries(v[p].baldes.map((b) => [b.balde, b.total]));

  it("cada lead rastreado cai em exatamente um motivo, e os motivos somam o total", () => {
    for (const p of ["meta_ads", "google_ads"] as const) {
      const soma = v[p].baldes.reduce((s, b) => s + b.total, 0);
      expect(soma).toBe(v[p].rastreados);
    }
    expect(totais("meta_ads")).toMatchObject({
      enviados: 1,
      aguardando_ou_erro: 1,
      pulado_anterior_a_configuracao: 1,
      nunca: 2,
    });
    expect(totais("google_ads")).toMatchObject({ pulado_outro: 1 });
  });

  it("o total rastreado é o mesmo número do Rastreador", () => {
    const r = resumirRastreador({ contatos, vendas: [], envios: [], cliques: [] }, ["2026-12-02"], "UTC");
    expect(v.meta_ads.rastreados).toBe(r.plataformas.meta_ads.leads);
    expect(v.google_ads.rastreados).toBe(r.plataformas.google_ads.leads);
  });

  it("cada motivo traz a lista de negócios para abrir", () => {
    const enviados = v.meta_ads.baldes.find((b) => b.balde === "enviados")!;
    expect(enviados.itens).toEqual([{ leadId: "l1b", titulo: "Outro da Ana" }]);
    const nunca = v.meta_ads.baldes.find((b) => b.balde === "nunca")!;
    // Eva não tem negócio: aparece pelo nome do contato, sem link.
    expect(nunca.itens).toEqual(
      expect.arrayContaining([
        { leadId: "l4", titulo: "Negócio Duda" },
        { leadId: null, titulo: "Eva" },
      ]),
    );
  });
});

/** Fake que respeita `.range` e o teto de 1000 linhas do PostgREST. */
function adminPaginado(respostas: Record<string, unknown[]>) {
  const chamadas: Array<{ tabela: string; metodo: string; args: unknown[] }> = [];
  return {
    chamadas,
    admin: {
      from(tabela: string) {
        const q: Record<string, unknown> = {};
        let faixa: [number, number] = [0, 999];
        for (const m of ["select", "eq", "gte", "lte", "in", "limit", "order"])
          q[m] = (...args: unknown[]) => {
            chamadas.push({ tabela, metodo: m, args });
            return q;
          };
        q.range = (de: number, ate: number) => {
          chamadas.push({ tabela, metodo: "range", args: [de, ate] });
          faixa = [de, ate];
          return q;
        };
        q.then = (ok: (v: unknown) => unknown) =>
          Promise.resolve({
            data: (respostas[tabela] ?? []).slice(faixa[0], Math.min(faixa[1] + 1, faixa[0] + 1000)),
            error: null,
          }).then(ok);
        return q;
      },
    },
  };
}

describe("Verificar envio passa das 1000 linhas", () => {
  it("1500 contatos rastreados: total e soma batem com o Rastreador", async () => {
    const muitos: ContatoRastreado[] = Array.from({ length: 1500 }, (_, i) => ({
      id: `m${i}`,
      name: null,
      created_at: "2026-12-02T10:00:00Z",
      ad_platform: "meta_ads",
    }));
    const muitosLeads = muitos.map((c, i) => ({ id: `ml${i}`, contact_id: c.id, title: null }));
    const muitosEnvios = muitosLeads.map((l) => ({ lead_id: l.id, platform: "meta_ads", status: "sent", reason: null }));
    const { admin, chamadas } = adminPaginado({
      contacts: muitos,
      crm_leads: muitosLeads,
      ad_conversion_dispatches: muitosEnvios,
    });
    const v = await lerVerificacao(admin as never, "org", {
      from: new Date("2026-12-01T03:00:00Z"),
      to: new Date("2026-12-29T03:00:00Z"),
    });
    expect(v.meta_ads.rastreados).toBe(1500);
    expect(v.meta_ads.baldes.find((b) => b.balde === "enviados")?.total).toBe(1500);
    // Ordem determinística nas páginas de contatos (a mesma do Rastreador).
    expect(chamadas).toContainEqual({ tabela: "contacts", metodo: "order", args: ["created_at", { ascending: true }] });
    expect(chamadas).toContainEqual({ tabela: "contacts", metodo: "order", args: ["id", { ascending: true }] });
  });
});

describe("leitura do Verificar envio", () => {
  it("usa a mesma consulta de contatos do Rastreador e filtra a organização em tudo", async () => {
    const chamadas: Array<{ tabela: string; metodo: string; args: unknown[] }> = [];
    const respostas: Record<string, unknown> = {
      contacts: { data: contatos, error: null },
      crm_leads: { data: leads, error: null },
      ad_conversion_dispatches: { data: envios, error: null },
    };
    const admin = {
      from(tabela: string) {
        const q: Record<string, unknown> = {};
        for (const m of ["select", "eq", "gte", "lte", "in", "limit", "order", "range"])
          q[m] = (...args: unknown[]) => {
            chamadas.push({ tabela, metodo: m, args });
            return q;
          };
        q.then = (ok: (v: unknown) => unknown) => Promise.resolve(respostas[tabela]).then(ok);
        return q;
      },
    };
    const de = new Date("2026-12-01T03:00:00Z");
    const ate = new Date("2026-12-29T03:00:00Z");
    const v = await lerVerificacao(admin as never, "org", { from: de, to: ate });
    expect(v.meta_ads.rastreados).toBe(5);
    for (const tabela of ["contacts", "crm_leads", "ad_conversion_dispatches"])
      expect(chamadas).toContainEqual({ tabela, metodo: "eq", args: ["organization_id", "org"] });
    expect(chamadas).toContainEqual({ tabela: "contacts", metodo: "gte", args: ["created_at", de.toISOString()] });
    expect(chamadas).toContainEqual({ tabela: "contacts", metodo: "lte", args: ["created_at", ate.toISOString()] });
  });
});
