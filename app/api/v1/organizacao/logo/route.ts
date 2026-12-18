/**
 * Logo da EMPRESA usado nos documentos (proposta, orçamento) — gravado como URL
 * pública em `organizations.settings.documentos.logo_url`.
 *
 * Mesmo desenho de `app/api/v1/marca/logo/route.ts`: tipo decidido pelos bytes
 * (`lib/branding/imagem-enviada.ts`), prefixo `org/<orgId>/documentos/` montado
 * da org da SESSÃO (`requireRole`), caminho anterior lido do BANCO e apagado só
 * se estiver dentro desse prefixo. Falha ao apagar vira órfão, não erro.
 */
import type { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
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

export const dynamic = "force-dynamic";

const RECURSO = "organizations";

type Settings = Record<string, unknown>;

function prefixoDosDocumentos(orgId: string): string {
  return `org/${orgId}/documentos/`;
}

function documentosDe(settings: Settings): Record<string, unknown> {
  const d = settings.documentos;
  return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : {};
}

async function lerSettings(orgId: string): Promise<Settings | null> {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  if (error || !data) return null;
  const s = (data as { settings: unknown }).settings;
  return s && typeof s === "object" && !Array.isArray(s) ? (s as Settings) : {};
}

/** Troca SÓ `documentos.logo_url`, preservando o resto de `settings` e de `documentos`. */
async function gravarUrl(orgId: string, settings: Settings, url: string | null): Promise<boolean> {
  const novo = { ...settings, documentos: { ...documentosDe(settings), logo_url: url } };
  const { data, error } = await createAdminClient()
    .from("organizations")
    .update({ settings: novo })
    .eq("id", orgId)
    .select("id");
  if (error) {
    logger.error("[organizacao/logo] gravação falhou", { codigo: error.code, detalhe: error.message });
    return false;
  }
  return Array.isArray(data) && data.length === 1;
}

async function apagarAnterior(caminho: string | null): Promise<void> {
  if (!caminho) return;
  const { error } = await createAdminClient().storage.from(BUCKET_DE_LOGOS).remove([caminho]);
  if (error) {
    logger.warn("[organizacao/logo] arquivo anterior ficou órfão", { detalhe: error.message, caminho });
  }
}

async function auditar(
  req: NextRequest,
  requestId: string,
  orgId: string,
  userId: string,
  removido: boolean,
): Promise<void> {
  await audit({
    action: "organization.documents_logo_updated",
    actorUserId: userId,
    organizationId: orgId,
    resourceType: "organization",
    resourceId: orgId,
    requestId,
    ip: ipDoCliente(req.headers),
    userAgent: req.headers.get("user-agent") ?? null,
    metadata: { removido },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: RECURSO });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const prefixo = prefixoDosDocumentos(orgId);

  const form = await req.formData().catch(() => null);
  if (!form) {
    return fail("validation_failed", "Envie a imagem como multipart no campo 'arquivo'.", 422, { requestId });
  }
  const imagem = await lerImagemEnviada(form);
  if (!imagem.ok) return fail("validation_failed", imagem.mensagem, 422, { requestId });

  const base = baseDoStorage();
  const settings = await lerSettings(orgId);
  if (!base || !settings) {
    return fail("internal_error", "Erro ao salvar a logo.", 500, { requestId });
  }
  const anterior = caminhoAnteriorDaUrl(
    documentosDe(settings).logo_url as string | null | undefined,
    prefixo,
    base,
  );

  const caminho = caminhoNovoDoLogo(prefixo, imagem.ext);
  const { error: erroUp } = await createAdminClient()
    .storage.from(BUCKET_DE_LOGOS)
    .upload(caminho, imagem.bytes, { contentType: imagem.contentType, upsert: false });
  if (erroUp) {
    logger.error("[organizacao/logo] upload falhou", { detalhe: erroUp.message, requestId });
    return fail("internal_error", "Erro ao subir a logo.", 500, { requestId });
  }

  const url = urlPublicaDoLogo(caminho, base);
  if (!(await gravarUrl(orgId, settings, url))) {
    void createAdminClient().storage.from(BUCKET_DE_LOGOS).remove([caminho]);
    return fail("internal_error", "A logo não foi gravada.", 500, { requestId });
  }

  await apagarAnterior(anterior);
  await auditar(req, requestId, orgId, authz.user.id, false);
  return ok({ url }, { requestId });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: RECURSO });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const settings = await lerSettings(orgId);
  if (!settings) return fail("internal_error", "Erro ao remover a logo.", 500, { requestId });
  const anterior = caminhoAnteriorDaUrl(
    documentosDe(settings).logo_url as string | null | undefined,
    prefixoDosDocumentos(orgId),
    baseDoStorage(),
  );

  if (!(await gravarUrl(orgId, settings, null))) {
    return fail("internal_error", "A logo não foi removida.", 500, { requestId });
  }

  await apagarAnterior(anterior);
  await auditar(req, requestId, orgId, authz.user.id, true);
  return ok({ url: null }, { requestId });
}
