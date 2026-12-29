import { notFound, redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { idsDosProvedoresOferecidos } from "@/lib/ai/pontos/provedores-oferecidos";
import { lerIaPadrao } from "@/lib/ai/ia-padrao";
import { UUID_RX, lerComFallbackDeColunas } from "@/lib/agente-do-sistema/api";
import { AbasDoAgente } from "./_abas";
import {
  SystemAgentEditor,
  type CredentialLite,
  type OtherAgentLite,
  type SystemAgentRow,
} from "../_form";

export const dynamic = "force-dynamic";

export default async function SystemAgentEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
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

  const [
    { data: agentRow },
    { data: others },
    { data: pipelines },
    { data: credentials },
    provedoresOferecidos,
    { data: produtosAtivos },
  ] = await Promise.all([
    lerComFallbackDeColunas((colunas) =>
      admin
        .from("system_agents")
        .select(colunas)
        .eq("id", id)
        .eq("organization_id", orgId)
        .maybeSingle(),
    ),
    admin
      .from("system_agents")
      .select("id, name, pipeline_ids")
      .eq("organization_id", orgId)
      .neq("id", id),
    admin
      .from("crm_pipelines")
      .select("id, name")
      .eq("organization_id", orgId)
      .order("name", { ascending: true }),
    admin
      .from("ai_provider_credentials_safe")
      .select(
        "id, label, provider, api_key_last4, validated_at, validation_error, is_active, created_at",
      )
      .eq("organization_id", orgId)
      .eq("is_active", true),
    idsDosProvedoresOferecidos(admin),
    admin
      .from("catalog_products")
      .select("id, nome")
      .eq("organization_id", orgId)
      .eq("ativo", true)
      .order("nome", { ascending: true })
      .limit(200),
  ]);
  if (!agentRow) notFound();

  // A chave gravada no agente pode estar inativa: sem ela na lista a tela não
  // deriva a empresa e abriria como "Padrão" sobre uma config que existe.
  const COLUNAS_CHAVE =
    "id, label, provider, api_key_last4, validated_at, validation_error, is_active, created_at";
  const lista = (credentials ?? []) as CredentialLite[];
  const salvaId = (agentRow as unknown as SystemAgentRow).credential_id;
  if (salvaId && !lista.some((c) => c.id === salvaId)) {
    const { data: salva } = await admin
      .from("ai_provider_credentials_safe")
      .select(COLUNAS_CHAVE)
      .eq("organization_id", orgId)
      .eq("id", salvaId)
      .maybeSingle();
    if (salva) lista.push(salva as CredentialLite);
  }

  const editor = (
    <SystemAgentEditor
      agent={agentRow as unknown as SystemAgentRow}
      otherAgents={(others ?? []) as OtherAgentLite[]}
      pipelines={(pipelines ?? []) as Array<{ id: string; name: string }>}
      credentials={lista}
      provedoresOferecidos={provedoresOferecidos}
      iaPadrao={await lerIaPadrao(admin)}
      canEdit={canEdit}
      produtosAtivos={(produtosAtivos ?? []) as Array<{ id: string; nome: string }>}
    />
  );

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      {(agentRow as unknown as SystemAgentRow).kind === "atendimento" ? (
        <AbasDoAgente agentId={id}>{editor}</AbasDoAgente>
      ) : (
        editor
      )}
    </div>
  );
}
