/**
 * POST /api/v1/reports/atendimento-v2/chat — chat de IA só de leitura do
 * Relatório de atendimento. manager+. Responde em stream de TEXTO puro
 * (`toTextStreamResponse`, `text/plain; charset=utf-8`). Erros antes do stream
 * saem no wrapper `{ error: { code, message } }`.
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { stepCountIs, streamText } from "ai";
import type { NextRequest } from "next/server";
import { z } from "zod";

import {
  conferirTokensAntesDaChamada,
  MENSAGEM_TOKENS_ESGOTADOS,
  rastroDoModeloResolvido,
  registrarFalhaDaChamada,
  registrarUsoDaChamada,
} from "@/lib/ai/chamada-medida";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { TokensEsgotadosError } from "@/lib/cobranca/gate-de-tokens";
import { DEFAULT_CLASSIFIER_MODEL } from "@/lib/ai/gateway";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { ferramentasDoChat, MOLDURA_DO_CHAT } from "@/lib/relatorio-atendimento/chat";
import { filtrosSchema } from "@/lib/relatorio-atendimento/consulta";
import { createAdminClient } from "@/lib/supabase/admin";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LIMITE_POR_MINUTO = 20;
const MAX_HISTORICO = 12_000;

const corpoSchema = z.object({
  mensagens: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(2000) }))
    .min(1)
    .max(20)
    .refine((ms) => ms[ms.length - 1]?.role === "user", { message: "a última mensagem tem de ser do usuário" })
    .refine((ms) => ms.reduce((n, m) => n + m.content.length, 0) <= MAX_HISTORICO, {
      message: `o histórico passa de ${MAX_HISTORICO} caracteres`,
    }),
  filtros: filtrosSchema,
});

export async function POST(req: NextRequest) {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "reports" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const userId = authz.user.id;
  const suporte = await requireSupportWrite(orgId);
  if (suporte) return suporte;

  const bruto = await req.json().catch(() => null);
  const parsed = corpoSchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", "Pedido inválido.", 400, {
      requestId,
      details: parsed.error.issues.map((i) => ({ campo: i.path.join("."), mensagem: i.message })),
    });
  }

  const modelo = await resolverModeloDoPonto("draft_suggestion", orgId, DEFAULT_CLASSIFIER_MODEL, {
    naFaltaUsarOPadraoDaOrganizacao: true,
  }).catch(() => null);
  if (!modelo) {
    return fail("ia_sem_credencial", "Nenhum modelo de IA configurado para a empresa (IA › Credenciais).", 409, { requestId });
  }

  const teto = await checkRateLimit(`relatorio-chat:user:${userId}`, LIMITE_POR_MINUTO, 60);
  if (!teto.allowed) {
    const r = fail("rate_limited", "Muitas perguntas em pouco tempo. Espere um minuto.", 429, { requestId });
    r.headers.set("Retry-After", "60");
    r.headers.set("X-RateLimit-Limit", String(LIMITE_POR_MINUTO));
    r.headers.set("X-RateLimit-Remaining", "0");
    return r;
  }

  const admin = createAdminClient() as unknown as SupabaseClient;
  const { data: org } = await admin.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
  const tz = fusoUtilizavel((org as { timezone?: string | null } | null)?.timezone);

  const usadas = new Set<string>();
  let auditado = false;
  // Uma linha de audit por pergunta, seja qual for o desfecho (ok, erro, abortado).
  const auditarUmaVez = async (desfecho: "ok" | "erro" | "abortado") => {
    if (auditado) return;
    auditado = true;
    await audit({
      action: "report.chat_asked",
      actorUserId: userId,
      organizationId: orgId,
      resourceType: "reports",
      requestId,
      metadata: { mensagens: parsed.data.mensagens.length, ferramentas: [...usadas], modelo: modelo.modelId, desfecho },
    });
  };
  const { from, to } = parsed.data.filtros;
  const rastro = rastroDoModeloResolvido(getSkillsPool(), modelo, { organizationId: orgId, purpose: "draft_suggestion" });
  try {
    await conferirTokensAntesDaChamada(rastro);
  } catch (err) {
    if (err instanceof TokensEsgotadosError)
      return fail("tokens_esgotados", MENSAGEM_TOKENS_ESGOTADOS, 402, { requestId });
    throw err;
  }
  const inicio = Date.now();
  const result = streamText({
    model: modelo.model,
    system: `${MOLDURA_DO_CHAT}\nPeríodo selecionado na tela: ${from} a ${to} (fuso ${tz}).`,
    messages: parsed.data.mensagens.map((m) => ({ role: m.role, content: m.content })),
    tools: ferramentasDoChat({ admin, orgId, tz, filtrosBase: parsed.data.filtros, aoUsar: (n) => usadas.add(n) }),
    stopWhen: stepCountIs(6),
    maxOutputTokens: 1200,
    maxRetries: 1,
    onFinish: ({ totalUsage }) => void registrarUsoDaChamada(rastro, totalUsage, Date.now() - inicio),
    onError: ({ error }) => {
      void registrarFalhaDaChamada(rastro, error, Date.now() - inicio);
      logger.warn("[relatorio-chat] falhou", { organization_id: orgId, error: error instanceof Error ? error.message : String(error) });
      void auditarUmaVez("erro");
    },
    onAbort: () => void auditarUmaVez("abortado"),
    onEnd: () => auditarUmaVez("ok"),
  });

  const res = result.toTextStreamResponse();
  res.headers.set("X-Request-Id", requestId);
  return res;
}
