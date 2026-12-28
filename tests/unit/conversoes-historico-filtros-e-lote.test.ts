/**
 * Histórico de envios: filtros que devolvem linhas, opções de evento só do que
 * já saiu, e a seleção do reenvio em lote
 * (spec docs/superpowers/specs/2026-12-28-conversoes-verificar-e-reenviar-design.md).
 */
import { describe, expect, it } from "vitest";

import {
  ehReenviavel,
  lerFiltros,
  lerHistorico,
  lerOpcoesDeEvento,
  listarReenviaveis,
  LIMITE_DO_LOTE,
  opcoesDeEventoEnviado,
} from "@/lib/conversoes/historico";

const ETAPA = "11111111-1111-4111-8111-111111111111";
const AGORA = new Date("2026-12-28T12:00:00Z");

function adminGravador(respostas: Record<string, unknown>) {
  const chamadas: Array<{ tabela: string; metodo: string; args: unknown[] }> = [];
  return {
    chamadas,
    admin: {
      from(tabela: string) {
        const q: Record<string, unknown> = {};
        const registrar =
          (metodo: string) =>
          (...args: unknown[]) => {
            chamadas.push({ tabela, metodo, args });
            return q;
          };
        for (const m of ["select", "eq", "gte", "lte", "in", "not", "ilike", "or", "order", "range", "limit"])
          q[m] = registrar(m);
        const resposta = respostas[tabela] ?? { data: [], error: null, count: 0 };
        q.maybeSingle = async () => resposta;
        q.then = (ok: (v: unknown) => unknown) => Promise.resolve(resposta).then(ok);
        return q;
      },
    },
  };
}

const chamadasDe = (c: Array<{ metodo: string; args: unknown[] }>, metodo: string) =>
  c.filter((x) => x.metodo === metodo).map((x) => x.args);

describe("filtro Evento: só o que já foi enviado, com nome legível", () => {
  const ctx = { etapas: new Map([[ETAPA, "Novo contato"]]), regrasGoogle: new Map([[`Etapa:${ETAPA}`, "Lead"]]) };
  it("deduplica, rotula e marca a plataforma", () => {
    const opcoes = opcoesDeEventoEnviado(
      [
        { event_name: `MetaEtapa:${ETAPA}`, platform: "meta_ads" },
        { event_name: `MetaEtapa:${ETAPA}`, platform: "meta_ads" },
        { event_name: `Etapa:${ETAPA}`, platform: "google_ads" },
        { event_name: "Purchase", platform: "meta_ads" },
        { event_name: "Purchase", platform: "google_ads" },
      ],
      ctx,
    );
    expect(opcoes).toEqual([
      { valor: "Purchase", rotulo: "Compra" },
      { valor: `MetaEtapa:${ETAPA}`, rotulo: "Etapa: Novo contato (Meta)" },
      { valor: `Etapa:${ETAPA}`, rotulo: "Lead (Google)" },
    ]);
  });
  it("evento que nunca saiu não vira opção (era o que deixava a lista vazia)", () => {
    expect(opcoesDeEventoEnviado([], ctx)).toEqual([]);
  });
  it("a leitura pede só envios `sent` da organização da sessão", async () => {
    const { admin, chamadas } = adminGravador({
      ad_conversion_dispatches: { data: [{ event_name: "Purchase", platform: "google_ads" }], error: null },
    });
    const opcoes = await lerOpcoesDeEvento(admin as never, "org");
    expect(opcoes).toEqual([{ valor: "Purchase", rotulo: "Compra (Google)" }]);
    const disp = chamadas.filter((c) => c.tabela === "ad_conversion_dispatches");
    expect(chamadasDe(disp, "eq")).toEqual(
      expect.arrayContaining([
        ["organization_id", "org"],
        ["status", "sent"],
      ]),
    );
    for (const c of chamadas.filter((c) => c.tabela !== "ad_conversion_dispatches" && c.metodo === "eq"))
      expect(c.args).toEqual(["organization_id", "org"]);
  });
  it("a URL aceita todo evento que o livro-razão grava", () => {
    for (const e of ["PurchaseOutraOrigem", "PurchaseSemCliqueGoogle", "Lead", `MetaEtapa:${ETAPA}`])
      expect(lerFiltros({ evento: e }).evento).toBe(e);
    expect(lerFiltros({ evento: "a,b" }).evento).toBe("");
    expect(lerFiltros({ evento: "x".repeat(80) }).evento).toBe("");
  });
});

describe("cada filtro do histórico chega à consulta", () => {
  const ler = async (bruto: Record<string, string>) => {
    const linha = {
      id: "d1",
      lead_id: "l1",
      platform: "meta_ads",
      event_name: `MetaEtapa:${ETAPA}`,
      status: "sent",
      reason: null,
      detail: null,
      event_id: null,
      remote_request_id: null,
      google_action_id: null,
      value_cents: null,
      currency: null,
      event_occurred_at: null,
      attempted_at: "2026-12-27T10:00:00Z",
      crm_leads: { title: "Ana" },
    };
    const g = adminGravador({ ad_conversion_dispatches: { data: [linha], error: null, count: 1 } });
    const r = await lerHistorico(g.admin as never, "org", lerFiltros(bruto), AGORA);
    expect(r.linhas).toHaveLength(1);
    return g.chamadas;
  };
  it("período", async () => {
    const c = await ler({ periodo: "7d" });
    expect(chamadasDe(c, "gte")).toContainEqual(["attempted_at", "2026-12-21T12:00:00.000Z"]);
  });
  it("status", async () => {
    expect(chamadasDe(await ler({ situacao: "entregue" }), "eq")).toContainEqual(["status", "sent"]);
    expect(chamadasDe(await ler({ situacao: "aguardando" }), "or")).toHaveLength(1);
    expect(chamadasDe(await ler({ situacao: "nao_enviado" }), "not")[0]![0]).toBe("reason");
  });
  it("evento de etapa da Meta", async () => {
    expect(chamadasDe(await ler({ evento: `MetaEtapa:${ETAPA}` }), "eq")).toContainEqual([
      "event_name",
      `MetaEtapa:${ETAPA}`,
    ]);
  });
  it("plataforma", async () => {
    expect(chamadasDe(await ler({ plataforma: "meta_ads" }), "eq")).toContainEqual(["platform", "meta_ads"]);
  });
  it("busca", async () => {
    expect(chamadasDe(await ler({ busca: "Ana" }), "ilike")).toContainEqual(["crm_leads.title", "%Ana%"]);
  });
});

describe("reenvio em lote: quem é elegível", () => {
  const base = { event_name: "Purchase", event_occurred_at: "2026-12-01T00:00:00Z", reason: null };
  it("mesmos critérios da RPC por linha", () => {
    expect(ehReenviavel({ ...base, status: "error" })).toBe(true);
    expect(ehReenviavel({ ...base, status: "skipped", reason: "sem_atribuicao" })).toBe(true);
    expect(ehReenviavel({ ...base, status: "sent" })).toBe(false);
    expect(ehReenviavel({ ...base, status: "processing" })).toBe(false);
    expect(ehReenviavel({ ...base, status: "skipped", reason: "nova_tentativa_agendada" })).toBe(false);
    expect(ehReenviavel({ ...base, status: "skipped", event_occurred_at: null, reason: "sem_valor" })).toBe(false);
    expect(ehReenviavel({ ...base, status: "error", event_name: "PurchaseOutraOrigem" })).toBe(false);
    expect(ehReenviavel({ ...base, status: "error", event_name: `MetaEtapa:${ETAPA}` })).toBe(true);
  });
  it("seleciona dentro dos filtros, só elegíveis, e corta no limite", async () => {
    const linhas = Array.from({ length: LIMITE_DO_LOTE + 50 }, (_, i) => ({
      lead_id: `l${i}`,
      event_name: "Purchase",
      status: i % 2 === 0 ? "error" : "sent",
      reason: null,
      event_occurred_at: "2026-12-01T00:00:00Z",
    }));
    linhas.push(...Array.from({ length: LIMITE_DO_LOTE }, (_, i) => ({ ...linhas[0]!, lead_id: `e${i}` })));
    const { admin, chamadas } = adminGravador({ ad_conversion_dispatches: { data: linhas, error: null } });
    const r = await listarReenviaveis(
      admin as never,
      "org",
      lerFiltros({ plataforma: "google_ads", periodo: "7d" }),
      AGORA,
    );
    expect(r.itens).toHaveLength(LIMITE_DO_LOTE);
    expect(r.elegiveis).toBeGreaterThan(LIMITE_DO_LOTE);
    expect(r.itens.every((i) => i.evento === "Purchase")).toBe(true);
    const eq = chamadasDe(chamadas, "eq");
    expect(eq).toContainEqual(["organization_id", "org"]);
    expect(eq).toContainEqual(["crm_leads.organization_id", "org"]);
    expect(eq).toContainEqual(["platform", "google_ads"]);
    expect(chamadasDe(chamadas, "gte")).toContainEqual(["attempted_at", "2026-12-21T12:00:00.000Z"]);
  });
  it("falha de leitura lança", async () => {
    const { admin } = adminGravador({ ad_conversion_dispatches: { data: null, error: { message: "x" } } });
    await expect(listarReenviaveis(admin as never, "org", lerFiltros({}), AGORA)).rejects.toThrow();
  });
});
