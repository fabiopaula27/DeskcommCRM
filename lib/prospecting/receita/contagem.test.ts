import { describe, expect, it, vi } from "vitest";
import { ReceitaApiError } from "./cliente";
import { atualizarContagemReceita, formatarContagem, pendenteRestanteMs } from "./contagem";
import { filtrosReceitaSchema } from "./filtros";

const ORG = "6f1c1d5e-0b1a-4c8e-9a53-2f4f2b7a9e10";
const CAMP = "7a2d2e6f-1c2b-4d9f-8b64-3a5a3c8b0f21";
const filtros = filtrosReceitaSchema.parse({ uf: ["RJ"] });
const AGORA = new Date("2026-12-30T12:00:00.000Z");

function banco() {
  const sqls: { sql: string; params: unknown[] }[] = [];
  return { sqls, query: vi.fn(async (sql: string, params: unknown[]) => (sqls.push({ sql, params }), { rows: [], rowCount: 1 })) };
}

describe("atualizarContagemReceita", () => {
  it("grava total e horário em search.contagem, filtrando pela organização", async () => {
    const db = banco();
    const r = await atualizarContagemReceita(db, ORG, CAMP, filtros, { contarEmpresas: async () => 3420 }, AGORA);
    expect(r).toEqual({ total: 3420, em: AGORA.toISOString() });
    expect(JSON.parse(String(db.sqls[0]!.params[2]))).toEqual({ pendente: true, pendente_em: AGORA.toISOString() });
    const u = db.sqls[1]!;
    expect(u.sql).toContain("jsonb_set");
    expect(u.sql).toContain("organization_id=$1");
    expect(u.params.slice(0, 2)).toEqual([ORG, CAMP]);
    expect(JSON.parse(String(u.params[2]))).toEqual({ total: 3420, em: AGORA.toISOString() });
  });

  it("falha da API (404 de API antiga inclusive) devolve null e tira a marca de pendente", async () => {
    const db = banco();
    const r = await atualizarContagemReceita(db, ORG, CAMP, filtros, {
      contarEmpresas: async () => { throw new ReceitaApiError("x", "not_found", 404); },
    }, AGORA);
    expect(r).toBeNull();
    expect(db.sqls).toHaveLength(2);
    const limpa = db.sqls[1]!;
    expect(limpa.sql).toContain("- 'pendente' - 'pendente_em'");
    expect(limpa.sql).toContain("organization_id=$1");
    expect(limpa.params).toEqual([ORG, CAMP, AGORA.toISOString()]);
  });

  it("passou do prazo: devolve null, deixa pendente e grava quando a resposta chegar", async () => {
    const db = banco();
    let responder!: (n: number) => void;
    const r = await atualizarContagemReceita(
      db, ORG, CAMP, filtros,
      { contarEmpresas: () => new Promise<number>((res) => (responder = res)) },
      AGORA, 5,
    );
    expect(r).toBeNull();
    expect(db.sqls).toHaveLength(1);
    responder(99);
    await vi.waitFor(() => expect(db.sqls).toHaveLength(2));
    expect(JSON.parse(String(db.sqls[1]!.params[2]))).toEqual({ total: 99, em: AGORA.toISOString() });
  });

  it("erro depois do prazo também limpa a marca, sem rejeição solta", async () => {
    const db = banco();
    let falhar!: (e: Error) => void;
    await atualizarContagemReceita(
      db, ORG, CAMP, filtros,
      { contarEmpresas: () => new Promise<number>((_, rej) => (falhar = rej)) },
      AGORA, 5,
    );
    falhar(new Error("rede"));
    await vi.waitFor(() => expect(db.sqls).toHaveLength(2));
    expect(db.sqls[1]!.sql).toContain("- 'pendente'");
  });
});

describe("pendenteRestanteMs", () => {
  const search = { contagem: { pendente: true, pendente_em: AGORA.toISOString() } };

  it("vale por 2 minutos", () => {
    expect(pendenteRestanteMs(search, AGORA.getTime() + 60_000)).toBe(60_000);
    expect(pendenteRestanteMs(search, AGORA.getTime() + 121_000)).toBe(0);
    expect(pendenteRestanteMs({ contagem: { total: 1, em: "x" } }, AGORA.getTime())).toBe(0);
    expect(pendenteRestanteMs(null, AGORA.getTime())).toBe(0);
  });
});

describe("formatarContagem", () => {
  it("formata em pt-BR com ≈", () => {
    expect(formatarContagem(3420)).toBe("≈ 3.420");
  });
});
