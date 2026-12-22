import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";
import { lerComFallbackDeColunas } from "@/lib/agente-do-sistema/api";
import { inicioDoDia } from "@/lib/agente-do-sistema/regras";
import { resumoDoAgente } from "@/lib/agente-do-sistema/resumo";
import { fusoDaOrganizacao } from "@/lib/propostas/data-no-fuso";
import { SystemAgentsList, type SystemAgentListItem } from "./_list";

export const dynamic = "force-dynamic";

const SETE_DIAS_MS = 7 * 86_400_000;

/**
 * Lista dos agentes do sistema (manager+). As tabelas só aceitam o
 * service_role: o admin client filtra `organization_id` da sessão.
 */
export default async function SystemAgentsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const idioma = user.idioma;
  const isPlatform = user.is_platform_admin && !user.support;
  if (!isPlatform && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) redirect("/403");
  const canEdit = isPlatform || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;

  const admin = createAdminClient();
  const orgId = activeOrg.orgId;
  const agora = new Date();
  const fuso = await fusoDaOrganizacao(admin, orgId);
  const hoje = inicioDoDia(agora, fuso).toISOString();
  const seteDias = new Date(agora.getTime() - SETE_DIAS_MS).toISOString();

  const [{ data: agentRows }, { data: pipelineRows }] = await Promise.all([
    lerComFallbackDeColunas((colunas) =>
      admin
        .from("system_agents")
        .select(colunas)
        .eq("organization_id", orgId)
        .order("created_at", { ascending: true }),
    ),
    admin.from("crm_pipelines").select("id, name").eq("organization_id", orgId),
  ]);

  const nomeDoFunil = new Map((pipelineRows ?? []).map((p) => [p.id as string, p.name as string]));
  const linhas = (agentRows ?? []) as unknown as Array<{
    id: string;
    name: string;
    enabled: boolean;
    pipeline_ids: string[];
    daily_run_limit: number;
  }>;
  // Mesma contagem da rota /runs (count exato + custo paginado): contar linhas
  // aqui esbarraria no max_rows do PostgREST.
  const resumos = await Promise.all(
    linhas.map((a) => resumoDoAgente(admin, orgId, a.id, { limite: a.daily_run_limit, hoje, seteDias })),
  );

  const agents: SystemAgentListItem[] = linhas.map((a, i) => {
    const r = resumos[i];
    return {
      id: a.id,
      name: a.name,
      enabled: a.enabled,
      pipelines: a.pipeline_ids.map((id) => nomeDoFunil.get(id)).filter((n): n is string => Boolean(n)),
      execucoes_7d: r?.execucoes ?? 0,
      custo_usd_micros_7d: r?.custo_usd_micros ?? 0,
      limite_atingido_hoje: r?.limite_atingido_hoje ?? false,
    };
  });

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("Agente do sistema", idioma)}</h1>
        <p className="text-sm text-muted-foreground">
          {traduzir(
            "Uma IA silenciosa que lê as conversas e organiza o CRM por você — move etapas, põe etiquetas, preenche campos. Nunca envia mensagem.",
            idioma,
          )}
        </p>
      </header>
      <SystemAgentsList agents={agents} canEdit={canEdit} />
    </div>
  );
}
