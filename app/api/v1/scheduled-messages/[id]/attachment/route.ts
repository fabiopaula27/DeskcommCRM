/**
 * GET /api/v1/scheduled-messages/[id]/attachment — URL assinada (curta) do anexo.
 *
 * A linha é lida pelo client de RLS com o filtro da org da sessão; só então o
 * admin assina o caminho do bucket privado `whatsapp-media`.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { isMediaPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("not_found", t("Anexo não encontrado."), 404, { requestId });
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("scheduled_messages")
    .select("attachment_path, organization_id, conversation_id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  const linha = data as { attachment_path?: string | null; conversation_id?: string } | null;
  const caminho = linha?.attachment_path;
  // Reconfere a posse antes de assinar com o admin: o caminho tem de estar sob a
  // pasta da conversa DESTA linha, desta organização (além do CHECK do banco).
  if (!caminho || !linha?.conversation_id || !isMediaPathOwnedBy(caminho, org.orgId, linha.conversation_id)) {
    return fail("not_found", t("Anexo não encontrado."), 404, { requestId });
  }

  const { data: assinada, error } = await createAdminClient()
    .storage.from("whatsapp-media")
    .createSignedUrl(caminho, 300);
  if (error || !assinada?.signedUrl) {
    return fail("internal_error", t("Não foi possível abrir o anexo."), 500, { requestId });
  }
  return ok({ url: assinada.signedUrl }, { requestId });
}
