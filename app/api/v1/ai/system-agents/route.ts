import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/ai/system-agents — lista os agentes do sistema da org (manager+).
 * POST /api/v1/ai/system-agents — cria (admin), audit `system_agent.created`.
 *
 * Agente do sistema (spec 2026-12-17, migration 9127): IA silenciosa que opera
 * o CRM. As tabelas só aceitam escrita do service_role — o admin client filtra
 * `organization_id` vindo SEMPRE da sessão, nunca do body. O MFA em dívida é
 * cobrado pelo `requireRole`.
 */
import { randomUUID } from "node:crypto";

import { lerIaPadrao, MENSAGEM_IA_PADRAO_AUSENTE } from "@/lib/ai/ia-padrao";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { systemAgentInputSchema } from "@/lib/agente-do-sistema/config";
import {
  MENSAGEM_FALTA_9135,
  faltaMigration9133,
  lerComFallbackDeColunas,
  referenciaInvalida,
} from "@/lib/agente-do-sistema/api";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;

  const admin = createAdminClient();
  const { data, error } = await lerComFallbackDeColunas((colunas) =>
    admin
      .from("system_agents")
      .select(colunas)
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: true }),
  );
  if (error) return fail("internal_error", "Erro ao listar agentes do sistema.", 500, { requestId });

  return ok({ agents: data ?? [] }, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;
  const userId = authz.user.id;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", "Body JSON inválido.", 400, { requestId });
  }
  const parsed = systemAgentInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    const dePesos = parsed.error.issues.some((i) => i.path[0] === "evaluation_settings");
    return fail("validation_failed", "Campos inválidos.", dePesos ? 400 : 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const input = parsed.data;
  // O agente ainda não existe: não há pasta de exemplo a apontar. O exemplo
  // sobe depois, pela rota `[id]/exemplo`.
  if (Object.values(input.media_settings).some((c) => c?.exemplo_path)) {
    return fail("validation_failed", "O exemplo é enviado depois que o agente existe.", 422, {
      requestId,
      details: { field: "media_settings" },
    });
  }

  const admin = createAdminClient();
  let invalido: Awaited<ReturnType<typeof referenciaInvalida>>;
  try {
    invalido = await referenciaInvalida(admin, organizationId, input);
  } catch {
    return fail("internal_error", "Erro ao conferir funis e credencial.", 500, { requestId });
  }
  if (invalido) {
    return fail("validation_failed", "Funil ou credencial não pertence a esta organização.", 422, {
      requestId,
      details: { field: invalido },
    });
  }

  // "Padrão da organização" (9139): pedido explícito exige a IA padrão; sem
  // escolha nenhuma (nem chave, nem modelo), o agente novo nasce nela quando ela existe.
  const iaPadrao = await lerIaPadrao(admin);
  if (input.usa_ia_padrao === true && iaPadrao === null) {
    return fail("validation_failed", MENSAGEM_IA_PADRAO_AUSENTE, 422, { requestId });
  }
  const usaIaPadrao =
    input.usa_ia_padrao ?? (iaPadrao !== null && !input.credential_id && !input.model ? true : undefined);

  const grava9135 = input.kind !== "padrao" || input.evaluation_settings !== undefined;
  const { data: created, error } = await admin
    .from("system_agents")
    .insert({
      organization_id: organizationId,
      name: input.name,
      instructions: input.instructions,
      pipeline_ids: input.pipeline_ids,
      permissions: input.permissions,
      read_media: input.read_media,
      daily_run_limit: input.daily_run_limit,
      enabled: input.enabled,
      credential_id: input.credential_id ?? null,
      model: input.model ?? null,
      ...(usaIaPadrao !== undefined ? { usa_ia_padrao: usaIaPadrao } : {}),
      media_settings: input.media_settings,
      // Só quando o operador pede: sem isto um banco sem a 9135 segue criando agente padrão.
      ...(grava9135 ? { kind: input.kind, evaluation_settings: input.evaluation_settings ?? {} } : {}),
      created_by: userId,
    })
    .select("id")
    .single();
  if (grava9135 && faltaMigration9133(error)) return fail("state_conflict", MENSAGEM_FALTA_9135, 409, { requestId });
  if (error || !created) return fail("internal_error", "Erro ao criar agente do sistema.", 500, { requestId });

  void audit({
    action: "system_agent.created",
    actorUserId: userId,
    organizationId,
    resourceType: "system_agent",
    resourceId: created.id,
    requestId,
    metadata: { name: input.name, enabled: input.enabled, pipeline_count: input.pipeline_ids.length },
  });

  return ok({ id: created.id }, { status: 201, requestId });
}
