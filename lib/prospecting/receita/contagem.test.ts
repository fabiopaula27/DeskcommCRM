import { describe, expect, it, vi } from "vitest";
import { ReceitaApiError } from "./cliente";
import { atualizarContagemReceita, formatarContagem } from "./contagem";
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
    const u = db.sqls[0]!;
    expect(u.sql).toContain("jsonb_set");
    expect(u.sql).toContain("organization_id=$1");
    expect(u.params.slice(0, 2)).toEqual([ORG, CAMP]);
    expect(JSON.parse(String(u.params[2]))).toEqual({ total: 3420, em: AGORA.toISOString() });
  });

  it("falha da API (404 de API antiga inclusive) devolve null e não grava", async () => {
    const db = banco();
    const r = await atualizarContagemReceita(db, ORG, CAMP, filtros, {
      contarEmpresas: async () => { throw new ReceitaApiError("x", "not_found", 404); },
    }, AGORA);
    expect(r).toBeNull();
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe("formatarContagem", () => {
  it("formata em pt-BR com ≈", () => {
    expect(formatarContagem(3420)).toBe("≈ 3.420");
  });
});
