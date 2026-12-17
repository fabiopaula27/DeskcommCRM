import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET    /api/v1/ai/system-agents/:id — detalhe (manager+).
 * PATCH  /api/v1/ai/system-agents/:id — edição parcial (admin), audit `system_agent.updated`.
 * DELETE /api/v1/ai/system-agents/:id — remove (admin), audit `system_agent.deleted`.
 *   O histórico (system_agent_runs) cai junto pela FK em cascata.
 *
 * organization_id sempre da sessão — nunca do path/body.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { CHAVES_DE_PERMISSAO, PERMISSOES_PADRAO, systemAgentInputSchema } from "@/lib/agente-do-sistema/config";
import { SYSTEM_AGENT_COLUMNS, UUID_RX, referenciaInvalida } from "@/lib/agente-do-sistema/api";

export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ id: string }> };

/**
 * Parcial do mesmo schema do POST, mas SEM os `.default()` — senão um PATCH de
 * um campo só regravaria `enabled=false` e os demais padrões. As permissões
 * recebidas se fundem às gravadas (abaixo), nunca ao padrão.
 */
const shape = systemAgentInputSchema.shape;
const patchSchema = z
  .object({
    name: shape.name.optional(),
    instructions: shape.instructions.optional(),
    pipeline_ids: shape.pipeline_ids.optional(),
    permissions: z
      .object(Object.fromEntries(CHAVES_DE_PERMISSAO.map((k) => [k, z.boolean().optional()])) as Record<
        (typeof CHAVES_DE_PERMISSAO)[number],
        z.ZodOptional<z.ZodBoolean>
      >)
      .strict()
      .optional(),
    read_media: z.boolean().optional(),
    daily_run_limit: z.number().int().min(1).max(100000).optional(),
    enabled: z.boolean().optional(),
    credential_id: shape.credential_id,
    model: shape.model,
  })
  .strict();

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("manager", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;

  const { data, error } = await createAdminClient()
    .from("system_agents")
    .select(SYSTEM_AGENT_COLUMNS)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao buscar agente do sistema.", 500, { requestId });
  if (!data) return fail("not_found", "Agente do sistema não encontrado.", 404, { requestId });

  return ok({ agent: data }, { requestId });
}

export async function PATCH(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("admin", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", "Body JSON inválido.", 400, { requestId });
  }
  const parsed = patchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", "Campos inválidos.", 422, { requestId, details: parsed.error.flatten() });
  }
  const input = parsed.data;
  if (Object.keys(input).length === 0) {
    return fail("validation_failed", "Nada para atualizar.", 422, { requestId });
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

  const update: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (k !== "permissions" && v !== undefined) update[k] = v;
  }
  if (input.permissions) {
    const { data: atual, error: loadErr } = await admin
      .from("system_agents")
      .select("permissions")
      .eq("id", id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (loadErr) return fail("internal_error", "Erro ao buscar agente do sistema.", 500, { requestId });
    if (!atual) return fail("not_found", "Agente do sistema não encontrado.", 404, { requestId });
    const gravadas = (atual as { permissions?: Record<string, unknown> }).permissions ?? {};
    const base = Object.fromEntries(
      CHAVES_DE_PERMISSAO.map((k) => [k, typeof gravadas[k] === "boolean" ? gravadas[k] : PERMISSOES_PADRAO[k]]),
    );
    const recebidas = Object.fromEntries(Object.entries(input.permissions).filter(([, v]) => v !== undefined));
    update.permissions = { ...base, ...recebidas };
  }

  const { data, error } = await admin
    .from("system_agents")
    .update(update)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .select(SYSTEM_AGENT_COLUMNS)
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao atualizar agente do sistema.", 500, { requestId });
  if (!data) return fail("not_found", "Agente do sistema não encontrado.", 404, { requestId });

  void audit({
    action: "system_agent.updated",
    actorUserId: authz.user.id,
    organizationId,
    resourceType: "system_agent",
    resourceId: id,
    requestId,
    // Só os nomes dos campos: instruções podem ser longas e não são o recibo.
    metadata: { fields: Object.keys(update) },
  });

  return ok({ agent: data }, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("admin", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;

  const { data, error } = await createAdminClient()
    .from("system_agents")
    .delete()
    .eq("id", id)
    .eq("organization_id", organizationId)
    .select("id")
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao remover agente do sistema.", 500, { requestId });
  if (!data) return fail("not_found", "Agente do sistema não encontrado.", 404, { requestId });

  void audit({
    action: "system_agent.deleted",
    actorUserId: authz.user.id,
    organizationId,
    resourceType: "system_agent",
    resourceId: id,
    requestId,
  });

  return ok({ id }, { requestId });
}
