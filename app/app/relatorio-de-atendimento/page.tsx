import type { Metadata } from "next";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { isServiceRoleConfigured } from "@/lib/audit";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

import { RelatorioDeAtendimentoClient } from "./_components/RelatorioDeAtendimentoClient";
import type { Opcao } from "./_components/tipos";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Relatório de atendimento" };

export default async function RelatorioDeAtendimentoPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  const t = (texto: string) => traduzir(texto, user.idioma);

  // Mesma guarda de /app/relatorios: dono e gerentes.
  if (!activeOrg || ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Relatório de atendimento")}</h1>
        <p className="mt-2 text-sm text-text-muted">
          {t("Os relatórios da empresa são vistos pelo dono e pelos gerentes.")}
        </p>
      </div>
    );
  }

  const supabase = await createClient();
  const [{ data: org }, { data: membros }, { data: setores }] = await Promise.all([
    supabase.from("organizations").select("timezone").eq("id", activeOrg.orgId).maybeSingle(),
    supabase.from("user_organizations").select("user_id").eq("organization_id", activeOrg.orgId).is("revoked_at", null),
    supabase.from("attendant_sectors").select("id, name").eq("organization_id", activeOrg.orgId).order("name"),
  ]);

  let atendentes: Opcao[] = (membros ?? []).map((m) => ({ id: m.user_id, nome: m.user_id.slice(0, 8) }));
  if (isServiceRoleConfigured() && atendentes.length > 0) {
    const admin = createAdminClient();
    atendentes = await Promise.all(
      atendentes.map(async (p) => {
        const { data } = await admin.auth.admin.getUserById(p.id);
        const u = data?.user;
        return { id: p.id, nome: (u?.user_metadata?.full_name as string | undefined) ?? u?.email ?? p.nome };
      }),
    );
  }
  const idioma = tagDeIdioma(user.idioma);
  atendentes.sort((a, b) => a.nome.localeCompare(b.nome, idioma));

  return (
    <RelatorioDeAtendimentoClient
      tz={fusoUtilizavel(org?.timezone ?? null)}
      atendentes={atendentes}
      filas={(setores ?? []).map((s) => ({ id: s.id, nome: s.name }))}
    />
  );
}
