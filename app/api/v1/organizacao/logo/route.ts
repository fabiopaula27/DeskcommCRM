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

type Lido = { settings: Settings; updatedAt: string };

async function lerSettings(orgId: string): Promise<Lido | null> {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings, updated_at")
    .eq("id", orgId)
    .maybeSingle();
  if (error || !data) return null;
  const linha = data as { settings: unknown; updated_at: string };
  const s = linha.settings;
  return {
    settings: s && typeof s === "object" && !Array.isArray(s) ? (s as Settings) : {},
    updatedAt: linha.updated_at,
  };
}

const TENTATIVAS = 3;

type Gravacao =
  | { ok: true; anterior: string | null }
  | { ok: false; motivo: "conflito" | "erro" };

/**
 * Troca SÓ `documentos.logo_url`, preservando o resto de `settings` e de
 * `documentos` — com compare-and-set em `updated_at` (o trigger
 * `trg_organizations_touch` o renova a cada UPDATE). Assim um save concorrente
 * de Organização/Configurações entre a leitura e a escrita não é sobrescrito:
 * o UPDATE casa 0 linhas, relê-se e tenta de novo, até `TENTATIVAS` vezes.
 * O caminho anterior sai da MESMA leitura que a escrita usou.
 */
async function gravarUrl(orgId: string, prefixo: string, url: string | null): Promise<Gravacao> {
  for (let i = 0; i < TENTATIVAS; i++) {
    const lido = await lerSettings(orgId);
    if (!lido) return { ok: false, motivo: "erro" };
    const documentos = documentosDe(lido.settings);
    const novo = { ...lido.settings, documentos: { ...documentos, logo_url: url } };
    const { data, error } = await createAdminClient()
      .from("organizations")
      .update({ settings: novo })
      .eq("id", orgId)
      .eq("updated_at", lido.updatedAt)
      .select("id");
    if (error) {
      logger.error("[organizacao/logo] gravação falhou", { codigo: error.code, detalhe: error.message });
      return { ok: false, motivo: "erro" };
    }
    if (Array.isArray(data) && data.length === 1) {
      const atual = documentos.logo_url;
      return {
        ok: true,
        anterior: caminhoAnteriorDaUrl(typeof atual === "string" ? atual : null, prefixo, baseDoStorage()),
      };
    }
  }
  logger.warn("[organizacao/logo] settings mudou durante a gravação; desisti", { orgId });
  return { ok: false, motivo: "conflito" };
}

function falhaDeGravacao(g: { motivo: "conflito" | "erro" }, requestId: string): Response {
  return g.motivo === "conflito"
    ? fail("state_conflict", "As configurações da empresa mudaram enquanto a logo era salva. Tente de novo.", 409, { requestId })
    : fail("internal_error", "A logo não foi gravada.", 500, { requestId });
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
  if (!base) return fail("internal_error", "Erro ao salvar a logo.", 500, { requestId });

  const caminho = caminhoNovoDoLogo(prefixo, imagem.ext);
  const { error: erroUp } = await createAdminClient()
    .storage.from(BUCKET_DE_LOGOS)
    .upload(caminho, imagem.bytes, { contentType: imagem.contentType, upsert: false });
  if (erroUp) {
    logger.error("[organizacao/logo] upload falhou", { detalhe: erroUp.message, requestId });
    return fail("internal_error", "Erro ao subir a logo.", 500, { requestId });
  }

  // `settings` é lido SÓ agora, depois do upload, dentro do compare-and-set.
  const url = urlPublicaDoLogo(caminho, base);
  const gravado = await gravarUrl(orgId, prefixo, url);
  if (!gravado.ok) {
    void createAdminClient().storage.from(BUCKET_DE_LOGOS).remove([caminho]);
    return falhaDeGravacao(gravado, requestId);
  }

  await apagarAnterior(gravado.anterior);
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

  const gravado = await gravarUrl(orgId, prefixoDosDocumentos(orgId), null);
  if (!gravado.ok) return falhaDeGravacao(gravado, requestId);

  await apagarAnterior(gravado.anterior);
  await auditar(req, requestId, orgId, authz.user.id, true);
  return ok({ url: null }, { requestId });
}
