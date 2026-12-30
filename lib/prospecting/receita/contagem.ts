import { logger } from "@/lib/logger";
import type { FiltrosReceita } from "./filtros";

/**
 * Contagem APROXIMADA das empresas que os filtros de uma busca na Receita alcançam.
 * Vive em `prospecting_campaigns.search.contagem` (`{ total, em }`) — sem coluna nova.
 * Aproximada porque filtro que a API não conhece é ignorado por ela. Nunca lança:
 * API antiga (404), chave recusada ou rede fora devolvem `null` e nada é gravado.
 */
export type ContagemReceita = { total: number; em: string };

/** Salvar a busca nunca espera a contagem mais que isto. */
const PRAZO_MS = 4_000;

type Consulta = { query: (sql: string, params: unknown[]) => Promise<unknown> };

export async function atualizarContagemReceita(
  db: Consulta,
  org: string,
  campanhaId: string,
  filtros: FiltrosReceita,
  cliente: { contarEmpresas(f: FiltrosReceita): Promise<number> },
  agora: Date = new Date(),
  prazoMs = PRAZO_MS,
): Promise<ContagemReceita | null> {
  let total: number;
  let relogio: ReturnType<typeof setTimeout> | undefined;
  try {
    total = await Promise.race([
      cliente.contarEmpresas(filtros),
      new Promise<never>((_, rej) => {
        relogio = setTimeout(() => rej(new Error("contagem passou do prazo")), prazoMs);
      }),
    ]);
  } catch (e) {
    logger.warn("[prospecting.receita] contagem indisponível", {
      error: e instanceof Error ? e.message : String(e),
    });
    return null;
  } finally {
    clearTimeout(relogio);
  }
  const contagem: ContagemReceita = { total, em: agora.toISOString() };
  await db.query(
    "update prospecting_campaigns set search=jsonb_set(search,'{contagem}',$3::jsonb,true) where organization_id=$1 and id=$2 and search->>'origem'='receita'",
    [org, campanhaId, JSON.stringify(contagem)],
  );
  return contagem;
}

export function formatarContagem(total: number): string {
  return `≈ ${total.toLocaleString("pt-BR")}`;
}
