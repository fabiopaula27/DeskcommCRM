import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/channel-sessions/[id]/assumir — a conexão [id] (ativa) assume os
 *   serviços de uma conexão ARQUIVADA da mesma organização (`{ de }`).
 * GET  — lista as conexões arquivadas que a UI pode oferecer para assumir
 *   (arquivadas da org, com telefone, mais recentes primeiro, no máximo 20).
 *
 * Admin only. organization_id vem da sessão — nunca do body. A recusa de canal de
 * outra organização, origem ativa e destino arquivado mora na função do banco.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { mfaEmDivida } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { transferirServicos } from "@/lib/channels/transferir-servicos";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ de: z.uuid() });

type Context = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Context): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: "leitura" });
  if (!authz.ok) return authz.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "Canal inválido.", 422, { requestId });

  const { data, error } = await createAdminClient()
    .from("channel_sessions")
    .select("id, phone_number, display_name, waha_session_name")
    .eq("organization_id", authz.org.orgId)
    .not("archived_at", "is", null)
    .not("phone_number", "is", null)
    .neq("id", id)
    .order("archived_at", { ascending: false })
    .limit(20);
  if (error) return fail("internal_error", "Não foi possível carregar as conexões arquivadas.", 500, { requestId });

  const assumiveis = ((data ?? []) as {
    id: string;
    phone_number: string | null;
    display_name: string | null;
    waha_session_name: string | null;
  }[]).map((l) => ({
    id: l.id,
    phone_number: l.phone_number,
    label: l.display_name || l.waha_session_name || l.phone_number || l.id,
  }));
  return ok({ assumiveis }, { requestId });
}

export async function POST(req: NextRequest, { params }: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: true });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  if (await mfaEmDivida()) return fail("mfa_required", t("Confirme a verificação em duas etapas."), 403, { requestId });

  const { id } = await params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!z.uuid().safeParse(id).success || !parsed.success) {
    return fail("validation_failed", t("Dados inválidos."), 400, { requestId });
  }

  const r = await transferirServicos(createAdminClient(), {
    orgId: authz.org.orgId,
    de: parsed.data.de,
    para: id,
    actorUserId: authz.user.id,
    requestId,
  });
  if (r.ok) return ok({ contagens: r.contagens }, { requestId });

  if (r.motivo.includes("canal_de_outra_org")) return fail("not_found", t("Canal não encontrado."), 404, { requestId });
  if (r.motivo.includes("origem_nao_arquivada")) {
    return fail("origem_nao_arquivada", t("A conexão de origem ainda está ativa."), 409, { requestId });
  }
  if (r.motivo.includes("destino_arquivado")) {
    return fail("destino_arquivado", t("Esta conexão foi excluída e não pode assumir serviços."), 409, { requestId });
  }
  if (r.motivo.includes("mesmo_canal")) {
    return fail("mesmo_canal", t("Origem e destino são a mesma conexão."), 409, { requestId });
  }
  return fail("internal_error", t("Não foi possível passar os serviços. Tente novamente."), 500, { requestId });
}
