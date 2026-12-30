/**
 * O ANEXO DA MENSAGEM AGENDADA É CONFERIDO NO SERVIDOR, não declarado pelo cliente.
 *
 * O POST recebe só o caminho que o upload (`POST /conversations/[id]/media`)
 * devolveu. Antes de gravar: o caminho tem de estar sob `{org}/{conversa}/`
 * (`isMediaPathOwnedBy`), o objeto tem de EXISTIR no bucket, e o mime e o tamanho
 * gravados são os do Storage — passados pela MESMA allowlist e o MESMO teto do
 * upload (`validateOutboundMedia`). O que o corpo diz de mime/tamanho é ignorado.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { isMediaPathOwnedBy, validateOutboundMedia } from "@/lib/messaging/media/upload-validation";

export const BUCKET_DO_ANEXO = "whatsapp-media";

export type ConferenciaDoAnexo =
  | { ok: true; mime: string; size: number }
  | { ok: false; motivo: "fora_da_conversa" | "nao_existe" | "tipo_ou_tamanho"; mensagem: string };

export async function conferirAnexo(
  admin: SupabaseClient,
  caminho: string,
  organizationId: string,
  conversationId: string,
): Promise<ConferenciaDoAnexo> {
  if (!isMediaPathOwnedBy(caminho, organizationId, conversationId)) {
    return { ok: false, motivo: "fora_da_conversa", mensagem: "O anexo não pertence a esta conversa." };
  }
  const corte = caminho.lastIndexOf("/");
  const pasta = caminho.slice(0, corte);
  const nome = caminho.slice(corte + 1);
  const { data, error } = await admin.storage.from(BUCKET_DO_ANEXO).list(pasta, { search: nome, limit: 100 });
  const objeto = error ? undefined : (data ?? []).find((o) => o.name === nome);
  if (!objeto) {
    return { ok: false, motivo: "nao_existe", mensagem: "O arquivo enviado não foi encontrado. Envie de novo." };
  }
  const meta = (objeto.metadata ?? {}) as { mimetype?: string; size?: number };
  const mime = meta.mimetype ?? "";
  const size = Number(meta.size ?? 0);
  const veredito = validateOutboundMedia(mime, size);
  if (!veredito.ok) return { ok: false, motivo: "tipo_ou_tamanho", mensagem: veredito.message };
  return { ok: true, mime, size };
}
