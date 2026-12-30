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
import { agendamentoReceitaSchema, buscaReceitaInputSchema } from "./busca-schema";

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
    if (sql.includes("place_id like"))
      return { rows: (opcoes.jaNaOrg ?? []).map((cnpj) => ({ place_id: `cnpj:${cnpj}` })), rowCount: 0 };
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
  const u = sqls.filter((s) => s.sql.includes("update prospecting_campaigns set search")).at(-1);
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

  it("o lote não apaga a contagem que o botão gravou enquanto ele rodava", async () => {
    const { db, sqls } = dublê();
    const c = cliente([{ empresas: [empresa("00000000000001")], proximo: null }]);
    await importarLoteReceita(db, ORG, campanha(busca()), c, AGORA);
    const u = sqls.filter((q) => q.sql.includes("update prospecting_campaigns set search")).at(-1)!;
    expect(u.sql).toContain("search->'contagem'");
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

  it("limite no meio da página: a próxima rodada importa o resto, e não marca esgotada", async () => {
    const a = dublê();
    const pagina = {
      empresas: [empresa("00000000000001"), empresa("00000000000002"), empresa("00000000000003")],
      proximo: null,
    };
    const c1 = cliente([pagina]);
    const r1 = await importarLoteReceita(
      a.db,
      ORG,
      campanha(busca({ agendamento: { ...busca().agendamento, limite_diario: 2 } })),
      c1,
      AGORA,
    );
    expect((c1.listarEmpresas.mock.calls[0] as unknown[])[2]).toBe(2);
    expect(r1).toEqual({ inseridos: 2, pulados: 0, esgotou: false });
    const s1 = searchGravado(a.sqls);
    expect(s1).toMatchObject({ cursor: "00000000000002", esgotada: false });

    // Dia seguinte: a API devolve o que vem DEPOIS do cursor.
    const b = dublê();
    const c2 = cliente([{ empresas: [empresa("00000000000003")], proximo: null }]);
    const r2 = await importarLoteReceita(b.db, ORG, campanha(s1), c2, new Date("2026-12-11T15:00:00.000Z"));
    expect((c2.listarEmpresas.mock.calls[0] as unknown[])[1]).toBe("00000000000002");
    expect(r2).toEqual({ inseridos: 1, pulados: 0, esgotou: true });
  });

  it("erro da API na 2ª página preserva a contagem e o cursor da 1ª", async () => {
    const { db, sqls } = dublê();
    const c = cliente([{ empresas: [empresa("00000000000001")], proximo: "00000000000001" }]);
    c.listarEmpresas.mockImplementationOnce(async () => ({
      empresas: [empresa("00000000000001")],
      proximo: "00000000000001",
    }));
    c.listarEmpresas.mockImplementationOnce(async () => {
      throw new ReceitaApiError("x", "unavailable", 503);
    });
    await expect(importarLoteReceita(db, ORG, campanha(busca()), c, AGORA)).rejects.toThrow();
    expect(searchGravado(sqls)).toMatchObject({ cursor: "00000000000001", importados_hoje: 1, esgotada: false });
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
    const { campaign: c, repetida } = await criarBuscaReceita(p, ORG, "rid", "actor", INPUT, AGORA);
    expect(repetida).toBe(false);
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
    // Contato/negócio só no envio: a campanha já nasce com funnel_entry on_send.
    expect(JSON.parse(String(ins.params![4]))).toEqual({ funnel_entry: "on_send" });
  });

  it("recusa termina_em inválido (relógio inválido) sem tocar o banco", async () => {
    const { pool: p, sqls } = pool();
    await expect(criarBuscaReceita(p, ORG, "rid", "actor", INPUT, new Date(NaN))).rejects.toThrow();
    expect(sqls.some((q) => q.sql.startsWith("insert"))).toBe(false);
  });

  it("recusa agendamento inválido antes de tocar o banco", async () => {
    const { pool: p, sqls } = pool();
    await expect(
      criarBuscaReceita(p, ORG, "rid", "actor", { ...INPUT, agendamento: { ...INPUT.agendamento, semanas: 0 } }, AGORA),
    ).rejects.toThrow();
    expect(sqls.some((q) => q.sql.startsWith("insert"))).toBe(false);
  });

  it("é idempotente pelo request_id", async () => {
    const { pool: p, sqls } = pool({ id: CAMPANHA, search: { origem: "receita" } });
    const { campaign: c, repetida } = await criarBuscaReceita(p, ORG, "rid", "actor", INPUT, AGORA);
    expect(c.id).toBe(CAMPANHA);
    expect(repetida).toBe(true);
    expect(sqls.some((q) => q.sql.startsWith("insert into prospecting_campaigns"))).toBe(false);
  });
});

describe("buscaReceitaInputSchema", () => {
  const BASE = {
    limite_diario: 100,
    intervalo_segundos: 0,
    hora_inicio: "08:00",
    hora_fim: "18:00",
    fuso: "America/Sao_Paulo",
    dias: [1, 2, 3],
    semanas: 4,
  };
  it("aceita um agendamento válido", () => {
    expect(agendamentoReceitaSchema.safeParse(BASE).success).toBe(true);
  });
  it.each([
    ["limite 0", { limite_diario: 0 }],
    ["limite 1001", { limite_diario: 1001 }],
    ["intervalo negativo", { intervalo_segundos: -1 }],
    ["hora inválida", { hora_inicio: "8h" }],
    ["início depois do fim", { hora_inicio: "19:00" }],
    ["dias vazios", { dias: [] }],
    ["dia 7", { dias: [7] }],
    ["dias repetidos", { dias: [1, 1] }],
    ["fuso inválido", { fuso: "Marte/Olympus" }],
    ["semanas 13", { semanas: 13 }],
  ])("recusa %s", (_n, extra) => {
    expect(agendamentoReceitaSchema.safeParse({ ...BASE, ...extra }).success).toBe(false);
  });
  it("recusa CNPJ da blacklist sem 14 dígitos e aceita com máscara", () => {
    const base = {
      name: "Mercados",
      niche: "Mercados",
      filtros: {},
      agendamento: BASE,
      enriquecimento: { dados_socios: false, apenas_socio_admin: false, verificar_whatsapp: false, permitir_duplicados: false },
    };
    expect(buscaReceitaInputSchema.safeParse({ ...base, blacklist_cnpjs: ["123"] }).success).toBe(false);
    const ok = buscaReceitaInputSchema.safeParse({ ...base, blacklist_cnpjs: ["00.000.000/0000-02"] });
    expect(ok.success && ok.data.blacklist_cnpjs).toEqual(["00000000000002"]);
  });
});
