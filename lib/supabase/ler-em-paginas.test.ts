import { describe, expect, it } from "vitest";

import { lerEmPaginas, PAGINA_DO_POSTGREST } from "./ler-em-paginas";

/** Imita o PostgREST: nunca devolve mais que `max_rows` (1000), mesmo pedindo mais. */
function fonte(total: number) {
  const pedidos: [number, number][] = [];
  const linhas = Array.from({ length: total }, (_, i) => ({ i }));
  const montar = (de: number, ate: number) => {
    pedidos.push([de, ate]);
    const fim = Math.min(ate, de + 999);
    return Promise.resolve({ data: linhas.slice(de, fim + 1), error: null });
  };
  return { montar, pedidos };
}

describe("lerEmPaginas", () => {
  it("passa do teto de 1000 linhas do PostgREST", async () => {
    const { montar, pedidos } = fonte(2500);
    const r = await lerEmPaginas(montar, 50_000);
    expect(r.linhas).toHaveLength(2500);
    expect(r.cortado).toBe(false);
    expect(pedidos[0]).toEqual([0, PAGINA_DO_POSTGREST - 1]);
  });
  it("para no teto e avisa que cortou", async () => {
    const r = await lerEmPaginas(fonte(2500).montar, 1500);
    expect(r.linhas).toHaveLength(1500);
    expect(r.cortado).toBe(true);
  });
  it("teto exato sem mais linhas não é corte", async () => {
    const r = await lerEmPaginas(fonte(2000).montar, 2000);
    expect(r).toMatchObject({ cortado: false });
    expect(r.linhas).toHaveLength(2000);
  });
  it("erro de qualquer página lança", async () => {
    await expect(lerEmPaginas(() => Promise.resolve({ data: null, error: { message: "x" } }), 10)).rejects.toThrow();
  });
});
