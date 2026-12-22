import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { camposDoFunil } from "@/lib/leads/campos-do-funil";
import { createClient } from "@/lib/supabase/server";
import { CamposPersonalizadosClient, type EtapaDosCampos, type FunilDosCampos } from "./_client";

export const dynamic = "force-dynamic";

/**
 * Campos personalizados de todos os funis numa tela só. Mesmos gates de
 * Configurações › Funis: ver é manager+; editar é admin (ou platform admin fora
 * de suporte) — a mesma régua que `updatePipelineConfig` aplica no servidor.
 */
export default async function CamposPersonalizadosPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }
  const canEdit =
    (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;

  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_pipelines")
    .select("id, name, settings")
    .eq("organization_id", activeOrg.orgId)
    .eq("is_archived", false)
    .order("position");
  const funis: FunilDosCampos[] = (
    (data ?? []) as Array<{ id: string; name: string; settings: Record<string, unknown> | null }>
  ).map((p) => ({ id: p.id, name: p.name, fields: camposDoFunil(p.settings) }));

  const { data: etapas } = await supabase
    .from("crm_stages")
    .select("id, pipeline_id, name, is_archived, is_won, is_lost")
    .eq("organization_id", activeOrg.orgId)
    .order("position", { ascending: true });

  const idioma = user.idioma;
  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          {traduzir("Campos personalizados", idioma)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {traduzir("Os campos extras do negócio e do contato, funil por funil.", idioma)}
        </p>
      </header>
      <CamposPersonalizadosClient
        funis={funis}
        etapas={(etapas ?? []) as EtapaDosCampos[]}
        canEdit={canEdit}
      />
    </div>
  );
}
