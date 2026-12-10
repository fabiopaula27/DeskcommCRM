import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ audit: vi.fn(), importar: vi.fn(), enfileirar: vi.fn(), verificar: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("./busca", () => ({ importarLoteReceita: h.importar }));
vi.mock("../store", () => ({ enfileirarCandidatos: h.enfileirar }));
vi.mock("../whatsapp", () => ({ verificarWhatsappPendentes: h.verificar, TETO_DE_WHATSAPP_POR_RODADA: 15 }));

import { ReceitaApiError } from "./cliente";
import {
  deveImportarAgora,
  MSG_RECEITA_CHAVE_RECUSADA,
  rodadaReceita,
} from "./agendamento";
import type { AgendamentoReceita, BuscaDaReceita } from "../schema";
import type { Campaign } from "../store";

const AG: AgendamentoReceita = {
  limite_diario: 50,
  intervalo_segundos: 600,
  hora_inicio: "08:00",
  hora_fim: "18:00",
  fuso: "America/Sao_Paulo",
  dias: [1, 2, 3, 4, 5],
  semanas: 2,
};
// 2026-12-09 é quarta-feira; 13:00Z = 10:00 em São Paulo.
const QUARTA_10H = new Date("2026-12-09T13:00:00Z");

describe("deveImportarAgora", () => {
  it("verdadeiro dentro da janela, em dia marcado, sem rodada anterior", () => {
    expect(deveImportarAgora(AG, null, QUARTA_10H)).toBe(true);
  });
  it("falso fora da janela", () => {
    expect(deveImportarAgora(AG, null, new Date("2026-12-09T22:30:00Z"))).toBe(false); // 19:30
    expect(deveImportarAgora(AG, null, new Date("2026-12-09T10:59:00Z"))).toBe(false); // 07:59
  });
  it("falso em dia não marcado (domingo)", () => {
    expect(deveImportarAgora(AG, null, new Date("2026-12-13T13:00:00Z"))).toBe(false);
  });
  it("falso antes do intervalo, verdadeiro depois", () => {
    expect(deveImportarAgora(AG, "2026-12-09T12:55:00Z", QUARTA_10H)).toBe(false);
    expect(deveImportarAgora(AG, "2026-12-09T12:50:00Z", QUARTA_10H)).toBe(true);
  });
});

const ORG = "11111111-1111-4111-8111-111111111111";
const CONFIG = {
  agent_id: "22222222-2222-4222-8222-222222222222",
  channel_session_id: "33333333-3333-4333-8333-333333333333",
  pipeline_id: "44444444-4444-4444-8444-444444444444",
  stage_id: "55555555-5555-4555-8555-555555555555",
  qualified_stage_id: "66666666-6666-4666-8666-666666666666",
  instruction: "Instrução longa o bastante",
  qualification: "Qualificação longa o bastante",
  ofertas: ["site"],
  legal_basis_ref: "legítimo interesse",
};

function campanha(extra: Partial<BuscaDaReceita> = {}): Campaign {
  const search: BuscaDaReceita = {
    origem: "receita",
    name: "Busca",
    niche: "Padarias",
    blacklist_cnpjs: [],
    filtros: {} as BuscaDaReceita["filtros"],
    agendamento: AG,
    enriquecimento: { dados_socios: false, apenas_socio_admin: false, verificar_whatsapp: false, permitir_duplicados: false },
    cursor: null,
    importados_hoje: 0,
    dia_da_contagem: null,
    termina_em: "2026-12-20T00:00:00Z",
    esgotada: false,
    ...extra,
  };
  return { id: "c-1", organization_id: ORG, status: "running", search, config: CONFIG } as unknown as Campaign;
}

function fakeDb(opts: { pendentes?: number; search?: Partial<BuscaDaReceita> } = {}) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.startsWith("select search")) return { rows: [{ search: { ...campanha().search, ...(opts.search ?? {}) } }] };
      if (sql.includes("count(*)")) return { rows: [{ n: opts.pendentes ?? 0 }] };
      if (sql.startsWith("select * from prospecting_candidates")) return { rows: [] };
      return { rows: [] };
    }),
  };
  return { db, queries };
}

const deps = (over: Record<string, unknown> = {}) => ({
  lerConfig: vi.fn(async () => ({ baseUrl: "https://r.exemplo.com", apiKey: "chave-1234567" })),
  criarCliente: vi.fn(() => ({ listarEmpresas: vi.fn(), detalharEmpresa: vi.fn() })),
  consulta: vi.fn(async () => null),
  ...over,
});

beforeEach(() => {
  h.audit.mockReset();
  h.importar.mockReset().mockResolvedValue({ inseridos: 0, pulados: 0, esgotou: false });
  h.enfileirar.mockReset();
  h.verificar.mockReset().mockResolvedValue({ verificados: 0, semWhatsapp: 0, interrompida: false });
});

describe("rodadaReceita", () => {
  it("chave recusada (auth) pausa a campanha com a mensagem do produto", async () => {
    h.importar.mockRejectedValue(new ReceitaApiError("x", "auth", 401));
    const { db, queries } = fakeDb();
    const r = await rodadaReceita(db as never, {} as never, campanha(), QUARTA_10H, "req", deps());
    expect(r.estado).toBe("paused");
    const pausa = queries.find((q) => q.sql.includes("status='paused'"));
    expect(pausa?.params).toContain(MSG_RECEITA_CHAVE_RECUSADA);
    expect(MSG_RECEITA_CHAVE_RECUSADA).toBe(
      "Integração com o Sistema Receita recusou a chave. Confira em Configurar integração.",
    );
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("limite de consultas (rate_limit) só adia: não pausa", async () => {
    h.importar.mockRejectedValue(new ReceitaApiError("x", "rate_limit", 429, 120_000));
    const { db, queries } = fakeDb();
    const r = await rodadaReceita(db as never, {} as never, campanha(), QUARTA_10H, "req", deps());
    expect(r.estado).toBe("adiada");
    expect(queries.some((q) => q.sql.includes("status='paused'"))).toBe(false);
    const adia = queries.filter((q) => JSON.stringify(q.params).includes("adiada_ate")).at(-1);
    expect(JSON.stringify(adia?.params)).toContain("2026-12-09T13:02:00.000Z");
  });

  it("audita só quando importou algo", async () => {
    const { db } = fakeDb();
    await rodadaReceita(db as never, {} as never, campanha(), QUARTA_10H, "req", deps());
    expect(h.audit).not.toHaveBeenCalled();
    h.importar.mockResolvedValue({ inseridos: 3, pulados: 1, esgotou: false });
    await rodadaReceita(db as never, {} as never, campanha(), QUARTA_10H, "req", deps());
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit.mock.calls[0]![0]).toMatchObject({ organizationId: ORG, metadata: { inseridos: 3 } });
  });

  it("fora da janela não chama a API", async () => {
    const { db } = fakeDb();
    const d = deps();
    await rodadaReceita(db as never, {} as never, campanha(), new Date("2026-12-13T13:00:00Z"), "req", d);
    expect(h.importar).not.toHaveBeenCalled();
    expect(d.lerConfig).not.toHaveBeenCalled();
  });

  it("passou de termina_em → completed, sem importar", async () => {
    const { db, queries } = fakeDb();
    const r = await rodadaReceita(db as never, {} as never, campanha({ termina_em: "2026-12-01T00:00:00Z" }), QUARTA_10H, "req", deps());
    expect(r.estado).toBe("completed");
    expect(h.importar).not.toHaveBeenCalled();
    expect(queries.some((q) => q.sql.includes("status='completed'"))).toBe(true);
  });

  it("passou de termina_em com fila: não importa nem enfileira, deixa a fila terminar", async () => {
    const { db, queries } = fakeDb({ pendentes: 3 });
    const r = await rodadaReceita(db as never, {} as never, campanha({ termina_em: "2026-12-01T00:00:00Z" }), QUARTA_10H, "req", deps());
    expect(r.estado).toBe("running");
    expect(h.importar).not.toHaveBeenCalled();
    expect(h.enfileirar).not.toHaveBeenCalled();
    expect(queries.some((q) => q.sql.includes("status='completed'"))).toBe(false);
  });

  it("passou de termina_em: os novos (não enfileirados) viram não abordados com o motivo do prazo", async () => {
    const { db, queries } = fakeDb({ pendentes: 0 });
    await rodadaReceita(db as never, {} as never, campanha({ termina_em: "2026-12-01T00:00:00Z" }), QUARTA_10H, "req", deps());
    const pulo = queries.find((q) => q.sql.includes("status='skipped'") && q.sql.includes("status='new'"));
    expect(pulo?.params).toContain("Busca encerrada pelo prazo.");
    const iPulo = queries.indexOf(pulo!);
    const iConta = queries.findIndex((q) => q.sql.includes("count(*)"));
    expect(iPulo).toBeLessThan(iConta);
  });

  it("esgotada e sem fila → completed; com fila, segue", async () => {
    const vazia = fakeDb({ search: { esgotada: true }, pendentes: 0 });
    expect((await rodadaReceita(vazia.db as never, {} as never, campanha({ esgotada: true }), QUARTA_10H, "req", deps())).estado).toBe("completed");
    const cheia = fakeDb({ search: { esgotada: true }, pendentes: 2 });
    expect((await rodadaReceita(cheia.db as never, {} as never, campanha({ esgotada: true }), QUARTA_10H, "req", deps())).estado).toBe("running");
  });

  it("verificar_whatsapp com conexão capaz roda a verificação", async () => {
    const { db } = fakeDb();
    const consultar = vi.fn();
    await rodadaReceita(
      db as never,
      {} as never,
      campanha({ enriquecimento: { dados_socios: false, apenas_socio_admin: false, verificar_whatsapp: true, permitir_duplicados: false } }),
      QUARTA_10H,
      "req",
      deps({ consulta: vi.fn(async () => consultar) }),
    );
    expect(h.verificar).toHaveBeenCalledWith(db, ORG, "req", expect.any(Number), "c-1", 15, consultar);
  });

  it("nunca insere em contacts nem crm_leads", async () => {
    h.importar.mockResolvedValue({ inseridos: 3, pulados: 0, esgotou: false });
    const { db, queries } = fakeDb();
    await rodadaReceita(db as never, {} as never, campanha(), QUARTA_10H, "req", deps());
    expect(queries.some((q) => /insert into (contacts|crm_leads)/i.test(q.sql))).toBe(false);
  });

  it("termina_em inválido conta como vencido: completed, sem importar", async () => {
    const { db, queries } = fakeDb();
    const r = await rodadaReceita(db as never, {} as never, campanha({ termina_em: "não-é-data" }), QUARTA_10H, "req", deps());
    expect(r.estado).toBe("completed");
    expect(h.importar).not.toHaveBeenCalled();
    expect(queries.some((q) => q.sql.includes("status='completed'"))).toBe(true);
  });

  const COM_WHATS = { dados_socios: false, apenas_socio_admin: false, verificar_whatsapp: true, permitir_duplicados: false };

  it("fora da janela não confere WhatsApp", async () => {
    const { db } = fakeDb();
    await rodadaReceita(db as never, {} as never, campanha({ enriquecimento: COM_WHATS }), new Date("2026-12-13T13:00:00Z"), "req",
      deps({ consulta: vi.fn(async () => vi.fn()) }));
    expect(h.verificar).not.toHaveBeenCalled();
  });

  it("dentro da janela mas antes do intervalo, confere WhatsApp e enfileira mesmo sem importar", async () => {
    const { db, queries } = fakeDb();
    await rodadaReceita(db as never, {} as never, campanha({ enriquecimento: COM_WHATS, ultima_importacao_em: "2026-12-09T12:59:00Z" } as never), QUARTA_10H, "req",
      deps({ consulta: vi.fn(async () => vi.fn()) }));
    expect(h.importar).not.toHaveBeenCalled();
    expect(h.verificar).toHaveBeenCalled();
    expect(queries.some((q) => q.sql.includes("status='new'"))).toBe(true);
  });

  it("importação adiada (rate_limit) ainda confere WhatsApp e enfileira na mesma rodada", async () => {
    h.importar.mockRejectedValue(new ReceitaApiError("x", "unavailable", 503));
    const { db, queries } = fakeDb();
    const r = await rodadaReceita(db as never, {} as never, campanha({ enriquecimento: COM_WHATS }), QUARTA_10H, "req",
      deps({ consulta: vi.fn(async () => vi.fn()) }));
    expect(r.estado).toBe("adiada");
    expect(h.verificar).toHaveBeenCalled();
    expect(queries.some((q) => q.sql.includes("status='new'"))).toBe(true);
  });

  it("a seleção dos novos tem limite", async () => {
    const { db, queries } = fakeDb();
    await rodadaReceita(db as never, {} as never, campanha(), QUARTA_10H, "req", deps());
    const sel = queries.find((q) => q.sql.startsWith("select * from prospecting_candidates"));
    expect(sel?.sql).toMatch(/limit 200/);
  });
});
