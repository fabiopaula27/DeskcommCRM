/**
 * A busca na Receita cria só a campanha (rascunho) e os CANDIDATOS. Contato e negócio
 * nascem no primeiro envio, pela esteira de sempre — nenhuma query aqui toca
 * `contacts`/`crm_leads`. Sem banco: `db` é um dublê que responde por SQL.
 */
import { describe, expect, it, vi } from "vitest";

import type { Campaign } from "../store";
import type { BuscaDaReceita } from "../schema";
import { criarBuscaReceita, empresaParaProspect, importarLoteReceita } from "./busca";
import { ReceitaApiError, type EmpresaReceita, type SocioReceita } from "./cliente";
import { filtrosReceitaSchema } from "./filtros";

const ORG = "11111111-1111-4111-8111-111111111111";
const CAMPANHA = "33333333-3333-4333-8333-333333333333";

function empresa(cnpj: string, extra: Partial<EmpresaReceita> = {}): EmpresaReceita {
  return {
    cnpj,
    razao_social: `RAZAO ${cnpj}`,
    nome_fantasia: `Fantasia ${cnpj}`,
    situacao: 2,
    cnae_principal: 4711302,
    uf: "SP",
    municipio: 7107,
    email: "contato@exemplo.com",
    telefone: "11 3333-4444",
    ...extra,
  };
}

function busca(extra: Partial<BuscaDaReceita> = {}): BuscaDaReceita {
  return {
    origem: "receita",
    name: "Mercados SP",
    niche: "Mercados",
    blacklist_cnpjs: [],
    filtros: filtrosReceitaSchema.parse({ cnae: [4711302] }),
    agendamento: {
      limite_diario: 3,
      intervalo_segundos: 60,
      hora_inicio: "08:00",
      hora_fim: "18:00",
      fuso: "America/Sao_Paulo",
      dias: [1, 2, 3, 4, 5],
      semanas: 2,
    },
    enriquecimento: {
      dados_socios: false,
      apenas_socio_admin: false,
      verificar_whatsapp: false,
      permitir_duplicados: false,
    },
    cursor: null,
    importados_hoje: 0,
    dia_da_contagem: null,
    termina_em: "2026-12-24T12:00:00.000Z",
    esgotada: false,
    ...extra,
  };
}

function campanha(search: BuscaDaReceita): Campaign {
  return { id: CAMPANHA, organization_id: ORG, search } as unknown as Campaign;
}

function dublê(opcoes: { jaNaOrg?: string[] } = {}) {
  const sqls: { sql: string; params: unknown[] | undefined }[] = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    sqls.push({ sql, params });
    if (sql.includes("custom_fields'->>'cnpj'"))
      return { rows: (opcoes.jaNaOrg ?? []).map((cnpj) => ({ cnpj })), rowCount: 0 };
    if (sql.startsWith("insert into prospecting_candidates")) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  return { db: { query } as never, sqls };
}

function cliente(paginas: { empresas: EmpresaReceita[]; proximo: string | null }[], socios: SocioReceita[] = []) {
  let i = 0;
  return {
    listarEmpresas: vi.fn(async () => paginas[i++] ?? { empresas: [], proximo: null }),
    detalharEmpresa: vi.fn(async (cnpj: string) => ({ ...empresa(cnpj), socios })),
  };
}

const AGORA = new Date("2026-12-10T15:00:00.000Z"); // 12:00 em São Paulo

function searchGravado(sqls: { sql: string; params: unknown[] | undefined }[]): BuscaDaReceita {
  const u = sqls.find((s) => s.sql.includes("update prospecting_campaigns set search"));
  return u!.params![2] as BuscaDaReceita;
}

describe("empresaParaProspect", () => {
  const SOCIOS: SocioReceita[] = [
    { nome: "ANA", qualificacao: 49 },
    { nome: "BRUNO", qualificacao: 22 },
    { nome: "CARLA", qualificacao: 5 },
    { nome: "DIEGO", qualificacao: 10 },
    { nome: "EVA", qualificacao: 16 },
  ];

  it("mapeia a empresa e só os sócios administradores quando pedido", () => {
    const p = empresaParaProspect(empresa("12345678000199"), SOCIOS, true);
    expect(p).toMatchObject({
      key: "cnpj:12345678000199",
      name: "Fantasia 12345678000199",
      phone: "+551133334444",
      emails: ["contato@exemplo.com"],
      category: "4711302",
      address: "7107/SP",
      custom_fields: {
        cnpj: "12345678000199",
        razao_social: "RAZAO 12345678000199",
        socio_administrador: "ANA, CARLA, DIEGO, EVA",
      },
    });
  });

  it("sem filtro de admin lista todos; sem telefone, phone null; sem fantasia, razão social", () => {
    const p = empresaParaProspect(
      empresa("12345678000199", { telefone: null, nome_fantasia: "", email: null }),
      SOCIOS,
      false,
    );
    expect(p.phone).toBeNull();
    expect(p.name).toBe("RAZAO 12345678000199");
    expect(p.emails).toEqual([]);
    expect(p.custom_fields?.socio_administrador).toBe("ANA, BRUNO, CARLA, DIEGO, EVA");
  });

  it("sem sócios consultados, não grava socio_administrador", () => {
    const p = empresaParaProspect(empresa("12345678000199"), null, true);
    expect(p.custom_fields).not.toHaveProperty("socio_administrador");
  });
});

describe("importarLoteReceita", () => {
  it("importa até o limite diário, pula blacklist e grava cursor/contagem", async () => {
    const { db, sqls } = dublê();
    const c = cliente([
      { empresas: [empresa("00000000000001"), empresa("00000000000002")], proximo: "00000000000002" },
      { empresas: [empresa("00000000000003"), empresa("00000000000004")], proximo: "00000000000004" },
    ]);
    const r = await importarLoteReceita(
      db,
      ORG,
      campanha(busca({ blacklist_cnpjs: ["00.000.000/0000-02"] })),
      c,
      AGORA,
    );
    expect(r).toEqual({ inseridos: 3, pulados: 1, esgotou: false });
    const s = searchGravado(sqls);
    expect(s.importados_hoje).toBe(3);
    expect(s.dia_da_contagem).toBe("2026-12-10");
    expect(s.cursor).toBe("00000000000004");
    const chaves = sqls
      .filter((q) => q.sql.startsWith("insert into prospecting_candidates"))
      .map((q) => q.params![2]);
    expect(chaves).toEqual(["cnpj:00000000000001", "cnpj:00000000000003", "cnpj:00000000000004"]);
  });

  it("no mesmo dia com o limite cheio não chama a API", async () => {
    const { db } = dublê();
    const c = cliente([]);
    const r = await importarLoteReceita(
      db,
      ORG,
      campanha(busca({ importados_hoje: 3, dia_da_contagem: "2026-12-10" })),
      c,
      AGORA,
    );
    expect(r).toEqual({ inseridos: 0, pulados: 0, esgotou: false });
    expect(c.listarEmpresas).not.toHaveBeenCalled();
  });

  it("a virada do dia no fuso zera a contagem", async () => {
    const { db, sqls } = dublê();
    const c = cliente([{ empresas: [empresa("00000000000001")], proximo: null }]);
    // 02:30 UTC de 11/12 ainda é 10/12 em São Paulo; 04:00 UTC já é 11/12.
    const r = await importarLoteReceita(
      db,
      ORG,
      campanha(busca({ importados_hoje: 3, dia_da_contagem: "2026-12-10" })),
      c,
      new Date("2026-12-11T04:00:00.000Z"),
    );
    expect(r.inseridos).toBe(1);
    expect(searchGravado(sqls)).toMatchObject({ importados_hoje: 1, dia_da_contagem: "2026-12-11" });
  });

  it("proximo null marca a busca como esgotada", async () => {
    const { db, sqls } = dublê();
    const c = cliente([{ empresas: [empresa("00000000000001")], proximo: null }]);
    const r = await importarLoteReceita(db, ORG, campanha(busca()), c, AGORA);
    expect(r.esgotou).toBe(true);
    expect(searchGravado(sqls).esgotada).toBe(true);
  });

  it("pula CNPJ já na organização; com duplicados permitidos a chave leva a campanha", async () => {
    const a = dublê({ jaNaOrg: ["00000000000001"] });
    const r = await importarLoteReceita(
      a.db,
      ORG,
      campanha(busca()),
      cliente([{ empresas: [empresa("00000000000001"), empresa("00000000000002")], proximo: null }]),
      AGORA,
    );
    expect(r).toEqual({ inseridos: 1, pulados: 1, esgotou: true });

    const b = dublê({ jaNaOrg: ["00000000000001"] });
    await importarLoteReceita(
      b.db,
      ORG,
      campanha(busca({ enriquecimento: { ...busca().enriquecimento, permitir_duplicados: true } })),
      cliente([{ empresas: [empresa("00000000000001")], proximo: null }]),
      AGORA,
    );
    const ins = b.sqls.find((q) => q.sql.startsWith("insert into prospecting_candidates"));
    expect(ins!.params![2]).toBe(`cnpj:00000000000001:${CAMPANHA}`);
  });

  it("com dados de sócios, empresa não encontrada é pulada sem abortar o lote", async () => {
    const { db } = dublê();
    const c = cliente([{ empresas: [empresa("00000000000001"), empresa("00000000000002")], proximo: null }]);
    c.detalharEmpresa.mockImplementationOnce(async () => {
      throw new ReceitaApiError("x", "not_found", 404, undefined, "candidato");
    });
    const r = await importarLoteReceita(
      db,
      ORG,
      campanha(busca({ enriquecimento: { ...busca().enriquecimento, dados_socios: true } })),
      c,
      AGORA,
    );
    expect(r).toEqual({ inseridos: 1, pulados: 1, esgotou: true });
  });

  it("nenhuma query toca contacts ou crm_leads", async () => {
    const { db, sqls } = dublê();
    await importarLoteReceita(
      db,
      ORG,
      campanha(busca({ enriquecimento: { ...busca().enriquecimento, dados_socios: true } })),
      cliente([{ empresas: [empresa("00000000000001")], proximo: null }], [{ nome: "ANA", qualificacao: 49 }]),
      AGORA,
    );
    for (const { sql } of sqls) expect(sql).not.toMatch(/\b(contacts|crm_leads)\b/);
  });
});

describe("criarBuscaReceita", () => {
  function pool(existente: Record<string, unknown> | null = null) {
    const sqls: { sql: string; params: unknown[] | undefined }[] = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      sqls.push({ sql, params });
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }], rowCount: 1 };
      if (sql.includes("request_id=$2")) return { rows: existente ? [existente] : [], rowCount: 0 };
      if (sql.startsWith("insert into prospecting_campaigns"))
        return { rows: [{ id: CAMPANHA, search: params![3] }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const client = { query, release: vi.fn() };
    return { pool: { connect: async () => client } as never, sqls };
  }
  const INPUT = {
    name: "Mercados SP",
    niche: "Mercados",
    blacklist_cnpjs: ["00.000.000/0000-02"],
    filtros: filtrosReceitaSchema.parse({ cnae: [4711302] }),
    agendamento: busca().agendamento,
    enriquecimento: busca().enriquecimento,
  };

  it("cria a campanha em rascunho com o search da Receita", async () => {
    const { pool: p, sqls } = pool();
    const c = await criarBuscaReceita(p, ORG, "rid", "actor", INPUT, AGORA);
    const s = c.search as BuscaDaReceita;
    expect(s).toMatchObject({
      origem: "receita",
      blacklist_cnpjs: ["00000000000002"],
      cursor: null,
      importados_hoje: 0,
      esgotada: false,
      termina_em: "2026-12-24T15:00:00.000Z",
    });
    const ins = sqls.find((q) => q.sql.startsWith("insert into prospecting_campaigns"))!;
    expect(ins.sql).toContain("search_status");
  });

  it("é idempotente pelo request_id", async () => {
    const { pool: p, sqls } = pool({ id: CAMPANHA, search: { origem: "receita" } });
    const c = await criarBuscaReceita(p, ORG, "rid", "actor", INPUT, AGORA);
    expect(c.id).toBe(CAMPANHA);
    expect(sqls.some((q) => q.sql.startsWith("insert into prospecting_campaigns"))).toBe(false);
  });
});
