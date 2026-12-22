import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST   /api/v1/ai/system-agents/:id/exemplo — multipart `tipo` (foto|documento)
 *        + `arquivo`; guarda o arquivo de exemplo da leitura guiada (admin).
 * DELETE /api/v1/ai/system-agents/:id/exemplo?tipo=foto|documento — remove (admin).
 *
 * O exemplo mora no bucket privado `internal-media`, em
 * `<org>/system-agents/<agente>/<tipo>-exemplo.<ext>`, e o caminho fica em
 * `media_settings.<tipo>.exemplo_path`. MIME e tamanho são conferidos AQUI —
 * o navegador pode mentir. `organization_id` vem sempre da sessão.
 * Audit: `system_agent.example_uploaded` / `system_agent.example_removed`.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { faltaMigration9133, MENSAGEM_FALTA_9133, UUID_RX } from "@/lib/agente-do-sistema/api";
import {
  BUCKET_DO_EXEMPLO,
  EXEMPLO_MAX_BYTES,
  MIMES_DO_EXEMPLO,
  TIPOS_DE_MIDIA,
  exemploPertenceAoAgente,
  mimeDosBytes,
  normalizarMediaSettings,
  prefixoDoExemplo,
  type MediaSettings,
  type TipoDeMidia,
} from "@/lib/agente-do-sistema/media-settings";

export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ id: string }> };

function tipoValido(v: unknown): TipoDeMidia | null {
  return typeof v === "string" && (TIPOS_DE_MIDIA as readonly string[]).includes(v) ? (v as TipoDeMidia) : null;
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("admin", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;

  // Recusa antes de ler o corpo: o multipart carrega o arquivo mais um pouco de cabeçalho.
  const declarado = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declarado) && declarado > EXEMPLO_MAX_BYTES + 64 * 1024) {
    return fail("payload_too_large", "O arquivo excede o limite de 10 MB.", 413, { requestId });
  }

  const form = await req.formData().catch(() => null);
  if (!form) return fail("validation_failed", "Requisição multipart inválida.", 400, { requestId });

  const tipo = tipoValido(form.get("tipo"));
  if (!tipo) return fail("validation_failed", "tipo deve ser foto ou documento.", 422, { requestId });

  const arquivo = form.get("arquivo");
  if (!(arquivo instanceof File)) return fail("validation_failed", "Arquivo não informado.", 422, { requestId });

  if (arquivo.size > EXEMPLO_MAX_BYTES) {
    return fail("payload_too_large", "O arquivo excede o limite de 10 MB.", 413, { requestId });
  }
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  // O MIME declarado é do cliente: vale o que os primeiros bytes dizem.
  const sniffed = mimeDosBytes(bytes);
  const ext = sniffed ? MIMES_DO_EXEMPLO[tipo][sniffed] : undefined;
  if (!sniffed || !ext) {
    return fail(
      "unsupported_media_type",
      tipo === "foto" ? "Formato inválido. Envie JPG, PNG ou WebP." : "Formato inválido. Envie um PDF.",
      415,
      { requestId, details: { mime: arquivo.type } },
    );
  }

  const admin = createAdminClient();
  const { data: agente, error: loadErr } = await admin
    .from("system_agents")
    .select("id, media_settings")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (faltaMigration9133(loadErr)) return fail("state_conflict", MENSAGEM_FALTA_9133, 409, { requestId });
  if (loadErr) return fail("internal_error", "Erro ao buscar agente do sistema.", 500, { requestId });
  if (!agente) return fail("not_found", "Agente do sistema não encontrado.", 404, { requestId });

  const settings: MediaSettings = normalizarMediaSettings((agente as { media_settings?: unknown }).media_settings);
  const anterior = settings[tipo]?.exemplo_path ?? null;
  const path = `${prefixoDoExemplo(organizationId, id)}${tipo}-exemplo.${ext}`;

  const { error: upErr } = await admin.storage
    .from(BUCKET_DO_EXEMPLO)
    .upload(path, bytes, { contentType: sniffed, upsert: true });
  if (upErr) {
    logger.error("[system-agents/exemplo] upload falhou", { detalhe: upErr.message, requestId });
    return fail("internal_error", "Falha ao salvar o arquivo.", 500, { requestId });
  }

  settings[tipo] = {
    ativo: settings[tipo]?.ativo ?? false,
    origem: settings[tipo]?.origem ?? "equipe",
    instrucao: settings[tipo]?.instrucao ?? "",
    exemplo_path: path,
  };
  const { error: updErr } = await admin
    .from("system_agents")
    .update({ media_settings: settings })
    .eq("id", id)
    .eq("organization_id", organizationId);
  if (updErr) {
    await admin.storage.from(BUCKET_DO_EXEMPLO).remove([path]).catch(() => null);
    if (faltaMigration9133(updErr)) return fail("state_conflict", MENSAGEM_FALTA_9133, 409, { requestId });
    return fail("internal_error", "Erro ao gravar o exemplo no agente.", 500, { requestId });
  }

  // Trocou de formato (png → jpg): o arquivo antigo ficaria órfão no Storage.
  if (anterior && anterior !== path && exemploPertenceAoAgente(anterior, organizationId, id)) {
    await admin.storage.from(BUCKET_DO_EXEMPLO).remove([anterior]).catch(() => null);
  }

  void audit({
    action: "system_agent.example_uploaded",
    actorUserId: authz.user.id,
    organizationId,
    resourceType: "system_agent",
    resourceId: id,
    requestId,
    metadata: { tipo, mime: sniffed, size: arquivo.size },
  });

  return ok({ exemplo_path: path }, { status: 201, requestId });
}

export async function DELETE(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("admin", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;

  const tipo = tipoValido(new URL(req.url).searchParams.get("tipo"));
  if (!tipo) return fail("validation_failed", "tipo deve ser foto ou documento.", 422, { requestId });

  const admin = createAdminClient();
  const { data: agente, error: loadErr } = await admin
    .from("system_agents")
    .select("id, media_settings")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (faltaMigration9133(loadErr)) return fail("state_conflict", MENSAGEM_FALTA_9133, 409, { requestId });
  if (loadErr) return fail("internal_error", "Erro ao buscar agente do sistema.", 500, { requestId });
  if (!agente) return fail("not_found", "Agente do sistema não encontrado.", 404, { requestId });

  const settings = normalizarMediaSettings((agente as { media_settings?: unknown }).media_settings);
  const atual = settings[tipo];
  const path = atual?.exemplo_path ?? null;
  if (atual && path) {
    settings[tipo] = { ...atual, exemplo_path: null };
    const { error: updErr } = await admin
      .from("system_agents")
      .update({ media_settings: settings })
      .eq("id", id)
      .eq("organization_id", organizationId);
    if (faltaMigration9133(updErr)) return fail("state_conflict", MENSAGEM_FALTA_9133, 409, { requestId });
    if (updErr) return fail("internal_error", "Erro ao remover o exemplo.", 500, { requestId });
    if (exemploPertenceAoAgente(path, organizationId, id)) {
      await admin.storage.from(BUCKET_DO_EXEMPLO).remove([path]).catch(() => null);
    }
    void audit({
      action: "system_agent.example_removed",
      actorUserId: authz.user.id,
      organizationId,
      resourceType: "system_agent",
      resourceId: id,
      requestId,
      metadata: { tipo },
    });
  }

  return ok({ exemplo_path: null }, { requestId });
}
