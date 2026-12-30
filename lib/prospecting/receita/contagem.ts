import { logger } from "@/lib/logger";
import type { FiltrosReceita } from "./filtros";

/**
 * Contagem APROXIMADA das empresas que os filtros de uma busca na Receita alcançam.
 * Vive em `prospecting_campaigns.search.contagem` (`{ total, em }`) — sem coluna nova.
 * Aproximada porque filtro que a API não conhece é ignorado por ela. Nunca lança:
 * API antiga (404), chave recusada ou rede fora devolvem `null`.
 *
 * Filtro largo demora: a chamada pode passar do prazo de quem espera. Ela NÃO é abortada —
 * segue em segundo plano e grava o resultado quando chegar. Enquanto isso,
 * `search.contagem` leva `{ pendente: true, pendente_em }` (mais o total anterior, se havia).
 */
export type ContagemReceita = { total: number; em: string };

/** Salvar a busca nunca espera a contagem mais que isto. */
const PRAZO_MS = 4_000;

/** Passado isto, a marca de pendente é tida como abandonada (processo reiniciado). */
export const VALIDADE_DO_PENDENTE_MS = 2 * 60_000;

/** Quantos ms a marca de pendente ainda vale; 0 quando não há contagem em andamento. */
export function pendenteRestanteMs(search: unknown, agora: number): number {
  const c = (search as { contagem?: { pendente?: unknown; pendente_em?: unknown } } | null | undefined)?.contagem;
  if (c?.pendente !== true || typeof c.pendente_em !== "string") return 0;
  const desde = Date.parse(c.pendente_em);
  return Number.isNaN(desde) ? 0 : Math.max(0, desde + VALIDADE_DO_PENDENTE_MS - agora);
}

type Consulta = { query: (sql: string, params: unknown[]) => Promise<unknown> };

const ALVO = "where organization_id=$1 and id=$2 and search->>'origem'='receita'";

function avisar(e: unknown) {
  logger.warn("[prospecting.receita] contagem indisponível", {
    error: e instanceof Error ? e.message : String(e),
  });
}

/** Devolve a contagem se ela chegar (e for gravada) dentro do prazo; senão `null`. */
export async function atualizarContagemReceita(
  db: Consulta,
  org: string,
  campanhaId: string,
  filtros: FiltrosReceita,
  cliente: { contarEmpresas(f: FiltrosReceita): Promise<number> },
  agora: Date = new Date(),
  prazoMs = PRAZO_MS,
): Promise<ContagemReceita | null> {
  const marca = agora.toISOString();
  try {
    await db.query(
      `update prospecting_campaigns set search=jsonb_set(search,'{contagem}',coalesce(search->'contagem','{}'::jsonb) || $3::jsonb,true) ${ALVO}`,
      [org, campanhaId, JSON.stringify({ pendente: true, pendente_em: marca })],
    );
  } catch (e) {
    avisar(e);
  }

  const trabalho = (async (): Promise<ContagemReceita | null> => {
    try {
      const contagem: ContagemReceita = { total: await cliente.contarEmpresas(filtros), em: marca };
      await db.query(`update prospecting_campaigns set search=jsonb_set(search,'{contagem}',$3::jsonb,true) ${ALVO}`, [
        org,
        campanhaId,
        JSON.stringify(contagem),
      ]);
      return contagem;
    } catch (e) {
      avisar(e);
      try {
        // Tira só a marca DESTA chamada; o total anterior, se houver, fica.
        await db.query(
          `update prospecting_campaigns set search=jsonb_set(search,'{contagem}',(search->'contagem') - 'pendente' - 'pendente_em') ${ALVO} and search->'contagem'->>'pendente_em'=$3`,
          [org, campanhaId, marca],
        );
      } catch (erro) {
        avisar(erro);
      }
      return null;
    }
  })();

  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<null>((res) => {
    relogio = setTimeout(() => res(null), prazoMs);
  });
  try {
    return await Promise.race([trabalho, prazo]);
  } finally {
    clearTimeout(relogio);
  }
}

export function formatarContagem(total: number): string {
  return `≈ ${total.toLocaleString("pt-BR")}`;
}
