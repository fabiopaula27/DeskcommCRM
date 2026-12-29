/**
 * POST /api/v1/conversations/[id]/resumo — "Resumo da conversa" do Inbox.
 * Corpo: { de, ate (ISO), prompt? }. Lê só as mensagens do período e pede à IA
 * um resumo; com `prompt`, a IA segue a instrução da pessoa. Nada é enviado ao
 * cliente. Modelo: o do ponto `draft_suggestion` (ajudante do atendente).
 */
import { randomUUID } from "node:crypto";

import { generateText } from "ai";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { chamarModeloMedido, MENSAGEM_TOKENS_ESGOTADOS, rastroDoModeloResolvido } from "@/lib/ai/chamada-medida";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { TokensEsgotadosError } from "@/lib/cobranca/gate-de-tokens";
import { DEFAULT_CLASSIFIER_MODEL } from "@/lib/ai/gateway";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { montarTranscricao, INSTRUCOES_DO_RESUMO_DA_CONVERSA, type MensagemDoResumo } from "@/lib/conversas/resumo-da-conversa";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LIMITE = 600;

const corpoSchema = z
  .object({
    de: z.string().datetime({ offset: true }),
    ate: z.string().datetime({ offset: true }),
    prompt: z.string().trim().max(2000).optional().nullable(),
  })
  .refine((v) => new Date(v.de) <= new Date(v.ate), "A data inicial deve ser antes da final.");

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;

  const p = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) {
    return fail("validation_failed", p.error.issues[0]?.message ?? "Dados inválidos.", 400, { requestId });
  }

  const limite = await checkRateLimit(`conversa-resumo:${authz.user.id}`, 10, 60);
  if (!limite.allowed) return fail("rate_limited", "Muitos resumos seguidos. Tente em um minuto.", 429, { requestId });

  const orgId = authz.org.orgId;
  const db = await createClient();
  const { data: conversa } = await db
    .from("conversations")
    .select("id, contact_id")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (!conversa) return fail("not_found", "Conversa não encontrada.", 404, { requestId });

  const [org, msgs] = await Promise.all([
    db.from("organizations").select("timezone").eq("id", orgId).maybeSingle(),
    db
      .from("messages")
      .select("direction, body, media_derived_text, created_at")
      .eq("organization_id", orgId)
      .eq("conversation_id", id)
      .gte("created_at", p.data.de)
      .lte("created_at", p.data.ate)
      .order("created_at", { ascending: true })
      .limit(LIMITE),
  ]);
  if (msgs.error) return fail("internal_error", "Erro ao ler as mensagens.", 500, { requestId });

  const fuso = fusoUtilizavel((org.data as { timezone?: string | null } | null)?.timezone);
  const transcricao = montarTranscricao((msgs.data ?? []) as MensagemDoResumo[], fuso);
  if (!transcricao) {
    return ok({ texto: "Não há mensagens nesta conversa no período escolhido.", semMensagens: true }, { requestId });
  }

  const modelo = await resolverModeloDoPonto("draft_suggestion", orgId, DEFAULT_CLASSIFIER_MODEL, {
    naFaltaUsarOPadraoDaOrganizacao: true,
  }).catch(() => null);
  if (!modelo) {
    return fail("ai_not_configured", "Nenhum modelo de IA configurado para a empresa (IA › Credenciais).", 409, { requestId });
  }

  const pedido = p.data.prompt?.trim();
  try {
    const r = await chamarModeloMedido(
      rastroDoModeloResolvido(getSkillsPool(), modelo, {
        organizationId: orgId,
        purpose: "draft_suggestion",
        contactId: (conversa.contact_id as string | null) ?? null,
      }),
      () =>
        generateText({
          model: modelo.model,
          system: INSTRUCOES_DO_RESUMO_DA_CONVERSA,
          prompt: `${pedido ? `Instrução da pessoa: ${pedido}\n\n` : ""}Conversa:\n${transcricao}`,
          maxOutputTokens: 900,
        }),
    );
    const texto = r.text.trim();
    if (!texto) return fail("ai_empty", "A IA não devolveu resumo. Tente de novo.", 502, { requestId });
    await audit({
      action: "conversation.ai_summary",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "conversations",
      resourceId: id,
      requestId,
      metadata: { modelo: modelo.modelId, mensagens: (msgs.data ?? []).length, com_prompt: Boolean(pedido) },
    });
    return ok({ texto, semMensagens: false, contactId: conversa.contact_id ?? null }, { requestId });
  } catch (err) {
    if (err instanceof TokensEsgotadosError)
      return fail("tokens_esgotados", MENSAGEM_TOKENS_ESGOTADOS, 402, { requestId });
    logger.warn("[resumo-da-conversa] falhou", { organization_id: orgId, error: err instanceof Error ? err.message : String(err) });
    return fail("ai_failed", "A IA não respondeu agora. Tente de novo em instantes.", 502, { requestId });
  }
}
