import type { SupabaseClient } from "@supabase/supabase-js";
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
  const out: ConvidadoDoGrupo[] = [];
  try {
    const { data: grupo } = await db
      .from("calendar_meeting_groups")
      .select("primary_appointment_id")
      .eq("organization_id", org)
      .eq("id", groupId)
      .maybeSingle();
    const principal = (grupo as { primary_appointment_id?: string } | null)?.primary_appointment_id;

    const { data: linhas } = await db
      .from("calendar_appointments")
      .select("id,contact_id")
      .eq("organization_id", org)
      .eq("meeting_group_id", groupId);
    const contactIds = [
      ...new Set(
        ((linhas ?? []) as { id: string; contact_id: string | null }[])
          .filter((l) => l.id !== principal && l.contact_id)
          .map((l) => l.contact_id as string),
      ),
    ];
    if (contactIds.length) {
      const { data: contatos } = await db
        .from("contacts")
        .select("email,name,display_name,is_anonymized")
        .eq("organization_id", org)
        .in("id", contactIds);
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

    const { data: membros } = await db
      .from("calendar_meeting_group_users")
      .select("user_id")
      .eq("organization_id", org)
      .eq("group_id", groupId);
    for (const m of (membros ?? []) as { user_id: string }[]) {
      try {
        const { data } = await db.auth.admin.getUserById(m.user_id);
        if (!data?.user || data.user.id !== m.user_id) continue;
        const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
        const nome = [meta.full_name, meta.name].find((v) => typeof v === "string" && v.trim()) as
          | string
          | undefined;
        out.push({ email: data.user.email?.trim() || null, nome: nome?.trim() || null });
      } catch {
        // um atendente ilegível não derruba o convite dos demais
      }
    }
  } catch {
    // devolve o que já foi lido
  }
  return out;
}
