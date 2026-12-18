/**
 * Foto do PERFIL do usuário — gravada como URL pública em
 * `user_metadata.avatar_url`. É por usuário, não por organização: o prefixo é
 * `usuarios/<userId>/avatar/`, com o id vindo de `getUser()` (JWT validado no
 * servidor). Mesmo desenho de `app/api/v1/organizacao/logo/route.ts`.
 *
 * `user_metadata` é editável pelo próprio usuário via `auth.updateUser`, então a
 * URL anterior NÃO é confiável: só vira `remove` quando aponta para este Storage
 * e para dentro do prefixo deste usuário (`caminhoAnteriorDaUrl`).
 */
import type { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import type { User } from "@supabase/supabase-js";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { caminhoAnteriorDaUrl, lerImagemEnviada } from "@/lib/branding/imagem-enviada";
import {
  BUCKET_DE_LOGOS,
  baseDoStorage,
  caminhoNovoDoLogo,
  urlPublicaDoLogo,
} from "@/lib/branding/logo";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function prefixoDoAvatar(userId: string): string {
  return `usuarios/${userId}/avatar/`;
}

async function usuarioDaSessao(): Promise<User | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
}

async function gravarUrl(user: User, url: string | null): Promise<boolean> {
  const { error } = await createAdminClient().auth.admin.updateUserById(user.id, {
    user_metadata: { ...(user.user_metadata ?? {}), avatar_url: url },
  });
  if (error) {
    logger.error("[me/avatar] gravação falhou", { detalhe: error.message });
    return false;
  }
  return true;
}

async function apagarAnterior(caminho: string | null): Promise<void> {
  if (!caminho) return;
  const { error } = await createAdminClient().storage.from(BUCKET_DE_LOGOS).remove([caminho]);
  if (error) logger.warn("[me/avatar] arquivo anterior ficou órfão", { detalhe: error.message, caminho });
}

async function auditar(req: NextRequest, requestId: string, userId: string, removido: boolean): Promise<void> {
  await audit({
    action: "user.avatar_updated",
    actorUserId: userId,
    resourceType: "user",
    resourceId: userId,
    requestId,
    ip: ipDoCliente(req.headers),
    userAgent: req.headers.get("user-agent") ?? null,
    metadata: { removido },
  });
}

function anteriorDe(user: User, base: string): string | null {
  const atual = user.user_metadata?.avatar_url;
  return caminhoAnteriorDaUrl(typeof atual === "string" ? atual : null, prefixoDoAvatar(user.id), base);
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const user = await usuarioDaSessao();
  if (!user) return fail("unauthenticated", "Faça login.", 401, { requestId });

  const form = await req.formData().catch(() => null);
  if (!form) {
    return fail("validation_failed", "Envie a imagem como multipart no campo 'arquivo'.", 422, { requestId });
  }
  const imagem = await lerImagemEnviada(form);
  if (!imagem.ok) return fail("validation_failed", imagem.mensagem, 422, { requestId });

  const base = baseDoStorage();
  if (!base) return fail("internal_error", "Erro ao salvar a foto.", 500, { requestId });
  const anterior = anteriorDe(user, base);

  const caminho = caminhoNovoDoLogo(prefixoDoAvatar(user.id), imagem.ext);
  const { error: erroUp } = await createAdminClient()
    .storage.from(BUCKET_DE_LOGOS)
    .upload(caminho, imagem.bytes, { contentType: imagem.contentType, upsert: false });
  if (erroUp) {
    logger.error("[me/avatar] upload falhou", { detalhe: erroUp.message, requestId });
    return fail("internal_error", "Erro ao subir a foto.", 500, { requestId });
  }

  const url = urlPublicaDoLogo(caminho, base);
  if (!(await gravarUrl(user, url))) {
    void createAdminClient().storage.from(BUCKET_DE_LOGOS).remove([caminho]);
    return fail("internal_error", "A foto não foi gravada.", 500, { requestId });
  }

  await apagarAnterior(anterior);
  await auditar(req, requestId, user.id, false);
  return ok({ url }, { requestId });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const user = await usuarioDaSessao();
  if (!user) return fail("unauthenticated", "Faça login.", 401, { requestId });

  const anterior = anteriorDe(user, baseDoStorage());
  if (!(await gravarUrl(user, null))) {
    return fail("internal_error", "A foto não foi removida.", 500, { requestId });
  }

  await apagarAnterior(anterior);
  await auditar(req, requestId, user.id, true);
  return ok({ url: null }, { requestId });
}
