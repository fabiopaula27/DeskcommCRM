import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";

export interface ConvidadoDoGrupo {
  email: string | null;
  nome: string | null;
}

/**
 * Quem, além do contato da linha principal, está numa reunião em grupo: os
 * contatos das demais linhas do grupo e os atendentes (e-mail do login).
 *
 * Só a linha principal publica no Google (`google_publish_disabled` nas
 * extras); esta lista é o que vira `attendees` dela. Toda leitura filtra
 * `organization_id` — o admin client ignora a RLS. Falha de leitura devolve o
 * que já foi lido: convidado a menos é melhor que a sincronização travada.
 */
export async function lerConvidadosDoGrupo(
  db: SupabaseClient,
  org: string,
  groupId: string,
): Promise<ConvidadoDoGrupo[]> {
  try {
    return await ler(db, org, groupId);
  } catch (e) {
    // Lista parcial NUNCA volta: o push seria confirmado sem os convidados e
    // nada o repararia. Quem chama deixa propagar e o backoff tenta de novo.
    logger.error("[agenda-grupo] leitura dos convidados falhou", {
      grupo: groupId,
      erro: e instanceof Error ? e.message : "desconhecido",
    });
    throw e;
  }
}

async function ler(db: SupabaseClient, org: string, groupId: string): Promise<ConvidadoDoGrupo[]> {
  const out: ConvidadoDoGrupo[] = [];
  const { data: grupo, error: eGrupo } = await db
    .from("calendar_meeting_groups")
    .select("primary_appointment_id")
    .eq("organization_id", org)
    .eq("id", groupId)
    .maybeSingle();
  if (eGrupo) throw new Error(`grupo: ${eGrupo.message}`);
  const principal = (grupo as { primary_appointment_id?: string } | null)?.primary_appointment_id;

  const { data: linhas, error: eLinhas } = await db
    .from("calendar_appointments")
    .select("id,contact_id,status")
    .eq("organization_id", org)
    .eq("meeting_group_id", groupId);
  if (eLinhas) throw new Error(`linhas: ${eLinhas.message}`);
  const contactIds = [
    ...new Set(
      ((linhas ?? []) as { id: string; contact_id: string | null; status?: string }[])
        .filter((l) => l.id !== principal && l.contact_id && l.status !== "cancelled")
        .map((l) => l.contact_id as string),
    ),
  ];
  if (contactIds.length) {
    const { data: contatos, error: eContatos } = await db
      .from("contacts")
      .select("email,name,display_name,is_anonymized")
      .eq("organization_id", org)
      .in("id", contactIds);
    if (eContatos) throw new Error(`contatos: ${eContatos.message}`);
    for (const c of (contatos ?? []) as {
      email: string | null;
      name: string | null;
      display_name: string | null;
      is_anonymized: boolean | null;
    }[]) {
      if (c.is_anonymized) continue;
      out.push({ email: c.email?.trim() || null, nome: nomeDoContato(c) });
    }
  }

  const { data: membros, error: eMembros } = await db
    .from("calendar_meeting_group_users")
    .select("user_id")
    .eq("organization_id", org)
    .eq("group_id", groupId);
  if (eMembros) throw new Error(`atendentes: ${eMembros.message}`);
  for (const m of (membros ?? []) as { user_id: string }[]) {
    const { data, error } = await db.auth.admin.getUserById(m.user_id);
    if (error) throw new Error(`usuário: ${error.message}`);
    if (!data?.user || data.user.id !== m.user_id) continue;
    const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
    const nome = [meta.full_name, meta.name].find((v) => typeof v === "string" && v.trim()) as
      | string
      | undefined;
    out.push({ email: data.user.email?.trim() || null, nome: nome?.trim() || null });
  }
  return out;
}
