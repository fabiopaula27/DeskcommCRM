import { notFound, redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { idsDosProvedoresOferecidos } from "@/lib/ai/pontos/provedores-oferecidos";
import { SYSTEM_AGENT_COLUMNS, UUID_RX } from "@/lib/agente-do-sistema/api";
import { SystemAgentEditor, type CredentialLite, type OtherAgentLite, type SystemAgentRow } from "../_form";

export const dynamic = "force-dynamic";

export default async function SystemAgentEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_RX.test(id)) notFound();

  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const isPlatform = user.is_platform_admin && !user.support;
  if (!isPlatform && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) redirect("/403");
  const canEdit = isPlatform || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;

  const admin = createAdminClient();
  const orgId = activeOrg.orgId;

  const [{ data: agentRow }, { data: others }, { data: pipelines }, { data: credentials }] = await Promise.all([
    admin.from("system_agents").select(SYSTEM_AGENT_COLUMNS).eq("id", id).eq("organization_id", orgId).maybeSingle(),
    admin.from("system_agents").select("id, name, pipeline_ids").eq("organization_id", orgId).neq("id", id),
    admin.from("crm_pipelines").select("id, name").eq("organization_id", orgId).order("name", { ascending: true }),
    admin
      .from("ai_provider_credentials_safe")
      .select("id, label, provider, api_key_last4, validated_at, validation_error, is_active, created_at")
      .eq("organization_id", orgId)
      .eq("is_active", true),
  ]);
  if (!agentRow) notFound();

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <SystemAgentEditor
        agent={agentRow as unknown as SystemAgentRow}
        otherAgents={(others ?? []) as OtherAgentLite[]}
        pipelines={(pipelines ?? []) as Array<{ id: string; name: string }>}
        credentials={(credentials ?? []) as CredentialLite[]}
        provedoresOferecidos={await idsDosProvedoresOferecidos(admin)}
        canEdit={canEdit}
      />
    </div>
  );
}
