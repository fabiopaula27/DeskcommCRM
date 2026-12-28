/**
 * Os contatos criados no período, com a plataforma do anúncio de origem — a
 * definição de "lead rastreado" do Rastreador. Uma consulta só, usada pelo
 * Rastreador (`rastreador-carga.ts`) e pelo "Verificar envio"
 * (`lib/conversoes/verificacao.ts`): os dois números batem por construção.
 *
 * Lida em páginas, em ordem fixa (created_at, id): o PostgREST corta em 1000
 * linhas por resposta. Filtra a organização recebida (de fonte confiável).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { lerEmPaginas } from "@/lib/supabase/ler-em-paginas";

export const TETO_DE_CONTATOS = 50_000;

export interface ContatoDoPeriodoComId {
  id: string;
  name: string | null;
  created_at: string;
  ad_platform: string | null;
}

export async function lerContatosDoPeriodo(
  supabase: SupabaseClient,
  orgId: string,
  periodo: { from: Date; to: Date },
): Promise<ContatoDoPeriodoComId[]> {
  const de = periodo.from.toISOString();
  const ate = periodo.to.toISOString();
  const { linhas } = await lerEmPaginas<ContatoDoPeriodoComId>(
    (inicio, fim) =>
      supabase
        .from("contacts")
        .select("id, name, created_at, ad_platform:source_metadata->>ad_platform")
        .eq("organization_id", orgId)
        .gte("created_at", de)
        .lte("created_at", ate)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(inicio, fim),
    TETO_DE_CONTATOS,
  );
  return linhas;
}
