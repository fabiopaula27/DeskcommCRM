import type { Metadata } from "next";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { resumirHome, type LeadDaHome } from "@/lib/home/resumo";
import { nomeDaSaudacao } from "@/lib/home/saudacao";
import { createClient } from "@/lib/supabase/server";

import { PainelDaHome } from "./_components/PainelDaHome";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Home" };

/** Teto de leitura: acima disso a tela avisa que os números são parciais. */
const LIMITE = 20_000;

export default async function HomePage() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) return null;

  // Quem atende vê só os próprios negócios; gerente e admin, a empresa inteira.
  const daEmpresa = ROLE_RANK[org.role] >= ROLE_RANK.manager;
  const fuso = org.timezone || "America/Sao_Paulo";

  const supabase = await createClient();
  let q = supabase
    .from("crm_leads")
    .select("created_at, status, closed_at, updated_at, value_cents, source")
    .eq("organization_id", org.orgId)
    .order("created_at", { ascending: false })
    .limit(LIMITE);
  if (!daEmpresa) q = q.eq("owner_user_id", user.id);
  const { data } = await q;
  const leads = (data ?? []) as LeadDaHome[];

  // Logo da empresa (Organização › Logo da empresa). Só https; qualquer outra coisa some.
  const { data: orgRow } = await supabase.from("organizations").select("settings").eq("id", org.orgId).maybeSingle();
  const documentos = (orgRow?.settings as { documentos?: { logo_url?: unknown } } | null)?.documentos;
  const logoDaEmpresa =
    typeof documentos?.logo_url === "string" && documentos.logo_url.startsWith("https://") ? documentos.logo_url : null;

  return (
    <PainelDaHome
      resumo={resumirHome(leads, new Date(), fuso)}
      nomeDaPessoa={nomeDaSaudacao(user)}
      moeda={org.currency || "BRL"}
      fuso={fuso}
      escopo={daEmpresa ? "empresa" : "meus"}
      parcial={leads.length >= LIMITE}
      logoDaEmpresa={logoDaEmpresa}
    />
  );
}
