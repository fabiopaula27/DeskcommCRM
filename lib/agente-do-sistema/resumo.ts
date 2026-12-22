/**
 * Resumo de 7 dias de um agente do sistema — compartilhado pela rota
 * `/api/v1/ai/system-agents/:id/runs` e pela lista `/app/ai/system-agents`.
 *
 * O PostgREST corta cada leitura em max_rows (1000): contar linhas no cliente
 * subnotifica. Por isso execuções e "agiu" vêm de `count: exact, head` e o custo
 * é somado em páginas. `pulado:*` não chamou o modelo, então não conta.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { DESFECHOS_QUE_CONTAM_NO_LIMITE, dentroDoLimite } from "./regras";

const PAGINA = 1000;
const MAX_PAGINAS = 20;

export interface ResumoDoAgente {
  execucoes: number;
  agiu: number;
  custo_usd_micros: number;
  limite_atingido_hoje: boolean;
}

/** `hoje` = meia-noite no fuso da org (ISO); `seteDias` = agora − 7×24h (ISO). Devolve null em erro de banco. */
export async function resumoDoAgente(
  admin: SupabaseClient,
  organizationId: string,
  agentId: string,
  janela: { limite: number; hoje: string; seteDias: string },
): Promise<ResumoDoAgente | null> {
  // `execucoes` (7 dias) segue contando toda execução não pulada, `erro`
  // inclusive — é o painel de atividade. Só a conta do LIMITE de hoje usa
  // DESFECHOS_QUE_CONTAM_NO_LIMITE, a mesma lista do worker.
  const contarHoje = () =>
    admin
      .from("system_agent_runs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("system_agent_id", agentId)
      .gte("created_at", janela.hoje)
      .in("outcome", [...DESFECHOS_QUE_CONTAM_NO_LIMITE]);
  const contar = (desde: string, soAgiu: boolean) => {
    let q = admin
      .from("system_agent_runs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("system_agent_id", agentId)
      .gte("created_at", desde)
      .not("outcome", "like", "pulado:%");
    if (soAgiu) q = q.eq("outcome", "agiu");
    return q;
  };

  const somarCusto = async (): Promise<number | null> => {
    let soma = 0;
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
      const de = pagina * PAGINA;
      const { data, error } = await admin
        .from("system_agent_runs")
        .select("cost_usd_micros")
        .eq("organization_id", organizationId)
        .eq("system_agent_id", agentId)
        .gte("created_at", janela.seteDias)
        .not("outcome", "like", "pulado:%")
        .order("created_at", { ascending: true })
        .range(de, de + PAGINA - 1);
      if (error) return null;
      const linhas = (data ?? []) as Array<{ cost_usd_micros: number | string | null }>;
      soma += linhas.reduce((s, l) => s + (Number(l.cost_usd_micros) || 0), 0);
      if (linhas.length < PAGINA) return soma;
    }
    logger.warn("system_agent.runs: soma de custo parou no teto de páginas — valor parcial", {
      organization_id: organizationId,
      system_agent_id: agentId,
      max_linhas: MAX_PAGINAS * PAGINA,
    });
    return soma;
  };

  const [execucoes, agiu, deHoje, custo] = await Promise.all([
    contar(janela.seteDias, false),
    contar(janela.seteDias, true),
    contarHoje(),
    somarCusto(),
  ]);
  if (execucoes.error || agiu.error || deHoje.error || custo === null) return null;

  return {
    execucoes: execucoes.count ?? 0,
    agiu: agiu.count ?? 0,
    custo_usd_micros: custo,
    limite_atingido_hoje: !dentroDoLimite(deHoje.count ?? 0, janela.limite),
  };
}
