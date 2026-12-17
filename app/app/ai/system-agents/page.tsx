import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";
import { SYSTEM_AGENT_COLUMNS } from "@/lib/agente-do-sistema/api";
import { dentroDoLimite, inicioDoDia } from "@/lib/agente-do-sistema/regras";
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
  const hoje = inicioDoDia(agora, fuso).getTime();
  const seteDias = new Date(agora.getTime() - SETE_DIAS_MS).toISOString();

  const [{ data: agentRows }, { data: pipelineRows }, { data: runRows }] = await Promise.all([
    admin
      .from("system_agents")
      .select(SYSTEM_AGENT_COLUMNS)
      .eq("organization_id", orgId)
      .order("created_at", { ascending: true }),
    admin.from("crm_pipelines").select("id, name").eq("organization_id", orgId),
    admin
      .from("system_agent_runs")
      .select("system_agent_id, cost_usd_micros, created_at")
      .eq("organization_id", orgId)
      .gte("created_at", seteDias)
      .not("outcome", "like", "pulado:%")
      .limit(10000),
  ]);

  const nomeDoFunil = new Map((pipelineRows ?? []).map((p) => [p.id as string, p.name as string]));
  const stats = new Map<string, { execucoes: number; custo: number; hoje: number }>();
  for (const r of (runRows ?? []) as Array<{ system_agent_id: string; cost_usd_micros: number | string | null; created_at: string }>) {
    const s = stats.get(r.system_agent_id) ?? { execucoes: 0, custo: 0, hoje: 0 };
    s.execucoes += 1;
    s.custo += Number(r.cost_usd_micros) || 0;
    if (new Date(r.created_at).getTime() >= hoje) s.hoje += 1;
    stats.set(r.system_agent_id, s);
  }

  const agents: SystemAgentListItem[] = (
    (agentRows ?? []) as Array<{ id: string; name: string; enabled: boolean; pipeline_ids: string[]; daily_run_limit: number }>
  ).map((a) => {
    const s = stats.get(a.id) ?? { execucoes: 0, custo: 0, hoje: 0 };
    return {
      id: a.id,
      name: a.name,
      enabled: a.enabled,
      pipelines: a.pipeline_ids.map((id) => nomeDoFunil.get(id)).filter((n): n is string => Boolean(n)),
      execucoes_7d: s.execucoes,
      custo_usd_micros_7d: s.custo,
      limite_atingido_hoje: !dentroDoLimite(s.hoje, a.daily_run_limit),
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
