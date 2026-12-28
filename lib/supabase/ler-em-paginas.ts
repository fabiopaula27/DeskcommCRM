/**
 * Lê todas as linhas de uma consulta do PostgREST, página por página.
 *
 * O PostgREST entrega no máximo `max_rows` (1000, em `supabase/config.toml`)
 * por resposta, e um `.limit(50_000)` não muda isso: passada a milésima linha,
 * o resto some calado. `montar(de, ate)` recebe a faixa e devolve a consulta já
 * filtrada e com ORDEM DETERMINÍSTICA (sem ordem, duas páginas podem repetir ou
 * pular linhas).
 */
export const PAGINA_DO_POSTGREST = 1000;

export async function lerEmPaginas<T>(
  montar: (de: number, ate: number) => PromiseLike<{ data: unknown; error: unknown }>,
  teto: number,
): Promise<{ linhas: T[]; cortado: boolean }> {
  const linhas: T[] = [];
  for (let de = 0; de <= teto; de += PAGINA_DO_POSTGREST) {
    // Pede uma linha além do teto na última página para saber se houve corte.
    const ate = Math.min(de + PAGINA_DO_POSTGREST, teto + 1) - 1;
    const { data, error } = await montar(de, ate);
    if (error) throw new Error("Falha ao ler uma página da consulta.");
    const pagina = (data ?? []) as T[];
    linhas.push(...pagina);
    if (pagina.length < ate - de + 1) return { linhas: linhas.slice(0, teto), cortado: false };
  }
  return { linhas: linhas.slice(0, teto), cortado: linhas.length > teto };
}
