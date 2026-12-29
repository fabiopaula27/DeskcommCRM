import { requireSupportWrite } from "@/lib/impersonate/support";
import { faltaMigration9133, MENSAGEM_FALTA_9133, MENSAGEM_FALTA_9135 } from "@/lib/agente-do-sistema/api";
import { lerIaPadrao, MENSAGEM_IA_PADRAO_AUSENTE } from "@/lib/ai/ia-padrao";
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
import {
  evaluationSettingsParcialSchema,
  evaluationSettingsSchema,
  fundirConfigDeAvaliacao,
  normalizarConfigDeAvaliacao,
} from "@/lib/avaliacao-atendimento/config";
import { CHAVES_DE_PERMISSAO, FONTES_DE_PRODUTOS, normalizarPermissoes, systemAgentInputSchema } from "@/lib/agente-do-sistema/config";
import { SYSTEM_AGENT_COLUMNS, UUID_RX, lerComFallbackDeColunas, referenciaInvalida } from "@/lib/agente-do-sistema/api";
import { TIPOS_DE_MIDIA, mediaSettingsSchema, normalizarMediaSettings, type MediaSettings } from "@/lib/agente-do-sistema/media-settings";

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
      .object({
        ...(Object.fromEntries(CHAVES_DE_PERMISSAO.map((k) => [k, z.boolean().optional()])) as Record<
          (typeof CHAVES_DE_PERMISSAO)[number],
          z.ZodOptional<z.ZodBoolean>
        >),
        produtos_fonte: z.enum(FONTES_DE_PRODUTOS).optional(),
        produtos_padrao_id: z.string().uuid().nullable().optional(),
      })
      .strict()
      .optional(),
    read_media: z.boolean().optional(),
    daily_run_limit: z.number().int().min(1).max(100000).optional(),
    enabled: z.boolean().optional(),
    credential_id: shape.credential_id,
    model: shape.model,
    usa_ia_padrao: shape.usa_ia_padrao,
    media_settings: mediaSettingsSchema.optional(),
    kind: z.enum(["padrao", "atendimento"]).optional(),
    evaluation_settings: evaluationSettingsParcialSchema.optional(),
  })
  .strict();

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("manager", { requestId, resource: "system_agents" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  const { data, error } = await lerComFallbackDeColunas((colunas) =>
    admin.from("system_agents").select(colunas).eq("id", id).eq("organization_id", authz.org.orgId).maybeSingle(),
  );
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
    const dePesos = parsed.error.issues.some((i) => i.path[0] === "evaluation_settings");
    return fail("validation_failed", "Campos inválidos.", dePesos ? 400 : 422, {
      requestId,
      details: parsed.error.flatten(),
    });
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
    return fail("validation_failed", "Funil, credencial ou produto padrão não pertence a esta organização (ou o produto está inativo).", 422, {
      requestId,
      details: { field: invalido },
    });
  }

  // "Padrão da organização" só existe com a IA padrão configurada (9139).
  if (input.usa_ia_padrao === true && (await lerIaPadrao(admin)) === null) {
    return fail("validation_failed", MENSAGEM_IA_PADRAO_AUSENTE, 422, { requestId });
  }

  const update: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (k !== "permissions" && k !== "media_settings" && k !== "evaluation_settings" && v !== undefined) update[k] = v;
  }
  if (input.media_settings) {
    // Fusão por tipo com o gravado: tipo ausente fica como está, e `exemplo_path`
    // NUNCA vem do cliente — só a rota `/exemplo` põe e tira o arquivo.
    const { data: atual, error: loadErr } = await admin
      .from("system_agents")
      .select("media_settings")
      .eq("id", id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (faltaMigration9133(loadErr)) return fail("state_conflict", MENSAGEM_FALTA_9133, 409, { requestId });
    if (loadErr) return fail("internal_error", "Erro ao buscar agente do sistema.", 500, { requestId });
    if (!atual) return fail("not_found", "Agente do sistema não encontrado.", 404, { requestId });
    const gravado = normalizarMediaSettings((atual as { media_settings?: unknown }).media_settings);
    const fundido: MediaSettings = { ...gravado };
    for (const tipo of TIPOS_DE_MIDIA) {
      const novo = input.media_settings[tipo];
      if (novo) fundido[tipo] = { ...novo, exemplo_path: gravado[tipo]?.exemplo_path ?? null };
    }
    update.media_settings = fundido;
  }
  if (input.evaluation_settings) {
    // Fusão sobre o gravado: mandar só `nota_minima_alerta` não pode zerar pesos
    // nem horas já personalizados. A soma 100 vale para o resultado fundido.
    const { data: atual, error: loadErr } = await admin
      .from("system_agents")
      .select("evaluation_settings")
      .eq("id", id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (faltaMigration9133(loadErr)) return fail("state_conflict", MENSAGEM_FALTA_9135, 409, { requestId });
    if (loadErr) return fail("internal_error", "Erro ao buscar agente do sistema.", 500, { requestId });
    if (!atual) return fail("not_found", "Agente do sistema não encontrado.", 404, { requestId });
    const gravado = normalizarConfigDeAvaliacao((atual as { evaluation_settings?: unknown }).evaluation_settings);
    const fundido = evaluationSettingsSchema.safeParse(fundirConfigDeAvaliacao(gravado, input.evaluation_settings));
    if (!fundido.success) {
      return fail("validation_failed", "Campos inválidos.", 400, {
        requestId,
        details: { fieldErrors: { evaluation_settings: fundido.error.issues.map((i) => i.message) } },
      });
    }
    update.evaluation_settings = fundido.data;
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
    // Parte do gravado normalizado: preserva produtos_fonte e produtos_padrao_id quando o PATCH não o traz.
    const base = normalizarPermissoes(gravadas);
    const recebidas = Object.fromEntries(Object.entries(input.permissions).filter(([, v]) => v !== undefined));
    update.permissions = { ...base, ...recebidas };
  }

  // `update` só ganha as colunas novas quando o operador as mandou; sem a 9133
  // aplicada, o PATCH dos campos antigos ainda funciona (a releitura recua).
  const { data, error } = await lerComFallbackDeColunas((colunas) =>
    admin
      .from("system_agents")
      .update(update)
      .eq("id", id)
      .eq("organization_id", organizationId)
      .select(colunas)
      .maybeSingle(),
  );
  if (faltaMigration9133(error)) {
    const so9135 = !input.media_settings && (input.kind !== undefined || input.evaluation_settings !== undefined);
    return fail("state_conflict", so9135 ? MENSAGEM_FALTA_9135 : MENSAGEM_FALTA_9133, 409, { requestId });
  }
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
