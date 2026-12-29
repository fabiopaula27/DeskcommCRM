/**
 * GET/POST /api/v1/admin/cobranca/servicos — o catálogo do menu Serviços no
 * painel do revendedor (migration 9141). Serviço é da INSTALAÇÃO, com
 * `organizacao_alvo` opcional. Leitura: platform admin; escrita: platform admin
 * full + MFA conforme política. 404 com a chave `cobranca` desligada.
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { criarServico, listarServicosDoPainel } from "@/lib/cobranca/servicos/catalogo";
import { esquemaDoServico } from "@/lib/cobranca/servicos/vocabulario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(req: NextRequest) {
  const requestId = randomUUID();
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const incluirArquivados = req.nextUrl.searchParams.get("arquivados") === "1";
  try {
    return ok(await listarServicosDoPainel(admin, { incluirArquivados }), { requestId });
  } catch {
    return fail("internal_error", "Não foi possível ler os serviços", 500, { requestId });
  }
}

export async function POST(req: NextRequest) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });

  const corpo = esquemaDoServico.safeParse(await req.json().catch(() => null));
  if (!corpo.success) {
    return fail("validation_failed", "Serviço inválido", 400, { requestId, details: corpo.error.flatten() });
  }

  let servico;
  try {
    servico = await criarServico(admin, corpo.data, adminCtx.user.id);
  } catch {
    return fail("internal_error", "Não foi possível salvar o serviço", 500, { requestId });
  }

  void audit({
    action: "cobranca.servico_criado",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "cobranca_servico",
    resourceId: servico.id,
    requestId,
    metadata: semDescricao(corpo.data),
  });
  return ok(servico, { status: 201, requestId });
}

/** A descrição é texto livre: não vai ao audit (append-only, anos de retenção). */
function semDescricao(e: Record<string, unknown>): Record<string, unknown> {
  const { descricao: _descricao, ...resto } = e;
  return { ...resto, com_descricao: typeof _descricao === "string" && _descricao.length > 0 };
}
