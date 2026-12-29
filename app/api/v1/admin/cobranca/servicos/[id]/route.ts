/**
 * PATCH/DELETE /api/v1/admin/cobranca/servicos/[id] — editar e arquivar um
 * serviço do catálogo (migration 9141). DELETE é arquivar (lógico): o serviço
 * some do catálogo do cliente e as contratações seguem. `efeito` e `cobranca`
 * travam depois da 1ª contratação: 409 `servico_com_contratacoes`.
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { arquivarServico, editarServico } from "@/lib/cobranca/servicos/catalogo";
import { esquemaDaEdicaoDoServico } from "@/lib/cobranca/servicos/vocabulario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

type Contexto = { params: Promise<{ id: string }> };

async function preparar(ctx: Contexto, requestId: string) {
  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return { resposta: falhaDaEscritaDePlatformAdmin(err, requestId) } as const;
  }
  const admin = createAdminClient();
  const { id } = await ctx.params;
  if (!(await moduloLigado(admin, "cobranca")) || !z.string().uuid().safeParse(id).success) {
    return { resposta: fail("not_found", "Serviço não encontrado", 404, { requestId }) } as const;
  }
  return { adminCtx, admin, id } as const;
}

export async function PATCH(req: NextRequest, ctx: Contexto) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const p = await preparar(ctx, requestId);
  if ("resposta" in p) return p.resposta;

  const corpo = esquemaDaEdicaoDoServico.safeParse(await req.json().catch(() => null));
  if (!corpo.success) {
    return fail("validation_failed", "Edição de serviço inválida", 400, { requestId, details: corpo.error.flatten() });
  }

  let r;
  try {
    r = await editarServico(p.admin, p.id, corpo.data);
  } catch {
    return fail("internal_error", "Não foi possível salvar o serviço", 500, { requestId });
  }
  if (!r.ok) {
    if (r.codigo === "not_found") return fail("not_found", "Serviço não encontrado", 404, { requestId });
    if (r.codigo === "servico_com_contratacoes") {
      return fail("servico_com_contratacoes", "Este serviço já foi contratado: o efeito e a cobrança não mudam mais. Arquive e crie outro.", 409, { requestId });
    }
    return fail("validation_failed", "Serviço de tokens precisa da quantidade de tokens", 400, { requestId });
  }

  void audit({
    action: "cobranca.servico_editado",
    actorUserId: p.adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "cobranca_servico",
    resourceId: p.id,
    requestId,
    metadata: semDescricao(corpo.data),
  });
  return ok(r.servico, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Contexto) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const p = await preparar(ctx, requestId);
  if ("resposta" in p) return p.resposta;

  let arquivado: boolean;
  try {
    arquivado = await arquivarServico(p.admin, p.id);
  } catch {
    return fail("internal_error", "Não foi possível arquivar o serviço", 500, { requestId });
  }
  if (!arquivado) return fail("not_found", "Serviço não encontrado", 404, { requestId });

  void audit({
    action: "cobranca.servico_arquivado",
    actorUserId: p.adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "cobranca_servico",
    resourceId: p.id,
    requestId,
  });
  return ok({ id: p.id, arquivado: true }, { requestId });
}

/** A descrição é texto livre: não vai ao audit (append-only, anos de retenção). */
function semDescricao(e: Record<string, unknown>): Record<string, unknown> {
  const { descricao: _descricao, ...resto } = e;
  return { ...resto, com_descricao: typeof _descricao === "string" && _descricao.length > 0 };
}
