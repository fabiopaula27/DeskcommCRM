import type { SupabaseClient } from "@supabase/supabase-js";
import { googleRpc } from "@/lib/agenda/google/sync-store";
import { motivoDoMeet } from "@/lib/agenda/motivo-do-meet";
import { logger } from "@/lib/logger";

/**
 * ENVIO DO LINK DO MEET ÀS LINHAS EXTRAS DA REUNIÃO EM GRUPO.
 *
 * Quando a equipe autoriza o envio na PRINCIPAL ("Enviar link ao cliente" /
 * "Enviar quando ficar pronto" — ação `deliver` de `fn_meet_action`), a mesma
 * autorização vale para cada extra ativa: cada uma é autorizada pela MESMA
 * função, com a sessão de quem clicou (dono, papel, MFA e suporte conferidos
 * linha a linha no banco). O link chega às extras pelo gatilho de herança, e a
 * entrega sai quando ele fica pronto, como na individual.
 *
 * A conversa de cada contato é escolhida como a tela escolhe a da individual:
 * a mais recente, não-grupo e não encerrada (`GET /agendamentos/[id]`,
 * `destinations`). Contato sem conversa é PULADO e devolvido em `skipped` —
 * não há para onde mandar, e inventar destino seria pior.
 *
 * Não é transacional entre linhas, de propósito: cada autorização é um recibo
 * próprio (`meeting_delivery` da linha), e uma extra recusada (conversa
 * vencida, contato anonimizado) não deve desfazer o envio aos outros. Quem
 * falha volta em `failed`, com o motivo nomeado no registro.
 *
 * Só a PRINCIPAL propaga. Autorizar numa extra é só daquela extra.
 */
export interface EnvioAosExtras {
  group_id: string;
  authorized: string[];
  skipped: string[];
  failed: string[];
}

export async function autorizarEnvioAosExtras(
  db: SupabaseClient,
  org: string,
  appointmentId: string,
): Promise<EnvioAosExtras | null> {
  const { data: principal, error } = await db
    .from("calendar_appointments")
    .select("meeting_group_id, google_publish_disabled")
    .eq("organization_id", org)
    .eq("id", appointmentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const p = principal as { meeting_group_id: string | null; google_publish_disabled: boolean } | null;
  if (!p?.meeting_group_id || p.google_publish_disabled) return null;

  const { data: extras, error: erroExtras } = await db
    .from("calendar_appointments")
    .select("id, contact_id, revision, meeting_request_id")
    .eq("organization_id", org)
    .eq("meeting_group_id", p.meeting_group_id)
    .eq("google_publish_disabled", true)
    .neq("status", "cancelled");
  if (erroExtras) throw new Error(erroExtras.message);

  const resultado: EnvioAosExtras = { group_id: p.meeting_group_id, authorized: [], skipped: [], failed: [] };
  for (const e of (extras ?? []) as {
    id: string;
    contact_id: string | null;
    revision: number | string;
    meeting_request_id: string | null;
  }[]) {
    if (!e.contact_id) continue;
    const { data: conversa, error: erroConversa } = await db
      .from("conversations")
      .select("id")
      .eq("organization_id", org)
      .eq("contact_id", e.contact_id)
      .eq("is_group", false)
      .not("status", "in", "(closed,resolved,archived)")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (erroConversa) throw new Error(erroConversa.message);
    const conversaId = (conversa as { id: string } | null)?.id;
    if (!conversaId) {
      resultado.skipped.push(e.contact_id);
      continue;
    }
    try {
      await googleRpc(db, "fn_meet_action", {
        p_org: org,
        p_id: e.id,
        p_revision: String(e.revision),
        p_request: e.meeting_request_id ?? null,
        p_action: "deliver",
        p_conversation: conversaId,
      });
      resultado.authorized.push(e.contact_id);
    } catch (erro) {
      resultado.failed.push(e.contact_id);
      logger.error("agenda.meet_group_delivery_failed", {
        appointmentId: e.id,
        code: motivoDoMeet(erro).codigo,
      });
    }
  }
  return resultado;
}
