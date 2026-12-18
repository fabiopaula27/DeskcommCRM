// lib/propostas/vendedor-da-proposta.ts
//
// O "Vendedor" do PDF (visual Noturna) é o responsável humano pelo lead da
// proposta. Vem do lead, e não de quem clicou: a prévia e o envio montam o
// MESMO arquivo (`pdf-da-proposta.ts`), e o nome não pode mudar entre os dois.
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export async function vendedorDaProposta(
  admin: SupabaseClient,
  orgId: string,
  leadId: string | null | undefined,
): Promise<string | null> {
  if (!leadId) return null;
  const { data } = await admin
    .from("crm_leads")
    .select("owner_user_id")
    .eq("organization_id", orgId)
    .eq("id", leadId)
    .maybeSingle();
  const dono = (data as { owner_user_id: string | null } | null)?.owner_user_id ?? null;
  if (!dono) return null;
  return (await nomesDosAtendentes([dono])).get(dono)?.trim() || null;
}
