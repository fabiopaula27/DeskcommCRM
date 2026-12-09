import type { SupabaseClient } from "@supabase/supabase-js";

import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";

/**
 * Quem está na reunião em grupo, para o painel de detalhe.
 *
 * Contatos = as linhas ativas do grupo (a principal inclusive, marcada com
 * `principal`); equipe = só os ids de `calendar_meeting_group_users` — o nome
 * a tela resolve pela lista de pessoas que ela já carrega, e assim este
 * caminho não abre `auth.users`. Tudo filtrado pela organização resolvida no
 * servidor; `null` quando o compromisso não é de grupo.
 */
export interface ParticipantesDoGrupoDetalhe {
  group_id: string;
  contacts: Array<{ id: string; name: string; principal: boolean }>;
  team_user_ids: string[];
}

export async function participantesDoGrupo(
  db: SupabaseClient,
  org: string,
  groupId: string | null | undefined,
): Promise<ParticipantesDoGrupoDetalhe | null> {
  if (!groupId) return null;
  const [linhas, equipe] = await Promise.all([
    db
      .from("calendar_appointments")
      .select("id, contact_id, google_publish_disabled")
      .eq("organization_id", org)
      .eq("meeting_group_id", groupId)
      .neq("status", "cancelled")
      .not("contact_id", "is", null),
    db
      .from("calendar_meeting_group_users")
      .select("user_id")
      .eq("organization_id", org)
      .eq("group_id", groupId),
  ]);
  if (linhas.error) throw new Error(linhas.error.message);
  if (equipe.error) throw new Error(equipe.error.message);
  const rows = (linhas.data ?? []) as Array<{ id: string; contact_id: string; google_publish_disabled: boolean }>;
  const ids = rows.map((r) => r.contact_id);
  const contatos = ids.length
    ? await db
        .from("contacts")
        .select("id, name, display_name, phone_number")
        .eq("organization_id", org)
        .in("id", ids)
    : { data: [], error: null };
  if (contatos.error) throw new Error(contatos.error.message);
  const porId = new Map(
    ((contatos.data ?? []) as Array<{ id: string; name: string | null; display_name: string | null; phone_number: string | null }>).map(
      (c) => [c.id, c],
    ),
  );
  return {
    group_id: groupId,
    contacts: rows
      .filter((r) => porId.has(r.contact_id))
      .map((r) => ({
        id: r.contact_id,
        name: rotuloDoContato(porId.get(r.contact_id)!),
        principal: !r.google_publish_disabled,
      })),
    team_user_ids: ((equipe.data ?? []) as Array<{ user_id: string }>).map((u) => u.user_id),
  };
}
