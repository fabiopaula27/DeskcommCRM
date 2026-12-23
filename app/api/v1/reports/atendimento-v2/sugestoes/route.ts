/**
 * GET  /api/v1/reports/atendimento-v2/sugestoes?from&to&canal&user_id&setor_id
 *      — a última sugestão guardada para o mesmo período e filtros (ou null).
 * POST /api/v1/reports/atendimento-v2/sugestoes  (body = filtros)
 *      — gera com a IA, grava em service_report_suggestions, audita e devolve.
 * manager+, org da sessão. Sem texto de mensagem em nenhuma saída.
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { DEFAULT_CLASSIFIER_MODEL } from "@/lib/ai/gateway";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { tabelaInexistente } from "@/lib/avaliacao-atendimento/consulta";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { filtrosSchema, type FiltrosDoRelatorio } from "@/lib/relatorio-atendimento/consulta";
import { lerContextoV2, metaDoRelatorio, type ContextoV2 } from "@/lib/relatorio-atendimento/rota";
import { gerarSugestoes } from "@/lib/relatorio-atendimento/sugestoes";
import { createAdminClient } from "@/lib/supabase/admin";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LIMITE_POR_MINUTO = 5;
const COLUNAS = "id, periodo_from, periodo_to, filtros, itens, modelo, created_at";

/** Filtros sem from/to, só chaves definidas, em ordem fixa — é a chave de busca. */
function filtrosGravaveis(f: FiltrosDoRelatorio): Record<string, string> {
  const r: Record<string, string> = {};
  if (f.canal) r.canal = f.canal;
  if (f.setor_id) r.setor_id = f.setor_id;
  if (f.user_id) r.user_id = f.user_id;
  return r;
}

function semMigration(requestId: string): Response {
  return fail(
    "relatorio_indisponivel",
    "Sugestões indisponíveis: rode a migration 9136 (relatório de atendimento) no banco.",
    409,
    { requestId },
  );
}

type Linha = { id: string; periodo_from: string; periodo_to: string; filtros: unknown; itens: unknown; modelo: string | null; created_at: string };
const publica = (l: Linha) => ({ id: l.id, itens: l.itens, modelo: l.modelo, gerado_em: l.created_at });

export async function GET(req: NextRequest) {
  const r = await lerContextoV2(req);
  if (!r.ok) return r.response;
  const ctx: ContextoV2 = r.ctx;
  const { data, error } = await ctx.admin
    .from("service_report_suggestions")
    .select(COLUNAS)
    .eq("organization_id", ctx.orgId)
    .eq("periodo_from", new Date(ctx.filtros.from).toISOString())
    .eq("periodo_to", new Date(ctx.filtros.to).toISOString())
    .eq("filtros", JSON.stringify(filtrosGravaveis(ctx.filtros)))
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) {
    if (tabelaInexistente(error)) return semMigration(ctx.requestId);
    logger.warn("[relatorio-sugestoes] leitura falhou", { organization_id: ctx.orgId, code: error.code });
    return fail("internal_error", "Não consegui ler as sugestões agora.", 500, { requestId: ctx.requestId });
  }
  const achada = ((data ?? []) as Linha[])[0];
  return ok(achada ? publica(achada) : null, { requestId: ctx.requestId, meta: metaDoRelatorio(ctx) });
}

export async function POST(req: NextRequest) {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "reports" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const userId = authz.user.id;
  const suporte = await requireSupportWrite(orgId);
  if (suporte) return suporte;

  const bruto = await req.json().catch(() => null);
  const parsed = filtrosSchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", "Filtros inválidos.", 400, {
      requestId,
      details: parsed.error.issues.map((i) => ({ campo: i.path.join("."), mensagem: i.message })),
    });
  }
  const filtros = parsed.data;

  const modelo = await resolverModeloDoPonto("draft_suggestion", orgId, DEFAULT_CLASSIFIER_MODEL, {
    naFaltaUsarOPadraoDaOrganizacao: true,
  }).catch((e: unknown) => {
    logger.warn("[relatorio-sugestoes] resolver modelo falhou", {
      organization_id: orgId,
      error: e instanceof Error ? e.message : String(e),
    });
    return null;
  });
  if (!modelo) {
    return fail("ia_sem_credencial", "Nenhum modelo de IA configurado para a empresa (IA › Credenciais).", 409, { requestId });
  }

  const teto = await checkRateLimit(`relatorio-sugestoes:user:${userId}`, LIMITE_POR_MINUTO, 60);
  if (!teto.allowed) {
    const r = fail("rate_limited", "Muitos pedidos em pouco tempo. Espere um minuto.", 429, { requestId });
    r.headers.set("Retry-After", "60");
    r.headers.set("X-RateLimit-Limit", String(LIMITE_POR_MINUTO));
    r.headers.set("X-RateLimit-Remaining", "0");
    return r;
  }

  const admin = createAdminClient() as unknown as SupabaseClient;
  const { data: org } = await admin.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
  const tz = fusoUtilizavel((org as { timezone?: string | null } | null)?.timezone);
  const ctx: ContextoV2 = { requestId, admin, orgId, tz, filtros };

  // Tabela ausente → avisa antes de gastar uma chamada de IA.
  const sonda = await admin.from("service_report_suggestions").select("id").eq("organization_id", orgId).limit(0);
  if (sonda.error) {
    if (tabelaInexistente(sonda.error)) return semMigration(requestId);
    logger.warn("[relatorio-sugestoes] sonda falhou", { organization_id: orgId, code: sonda.error.code });
    return fail("internal_error", "Não consegui preparar as sugestões agora.", 500, { requestId });
  }

  const g = await gerarSugestoes({ model: modelo.model }, { admin, orgId, tz }, filtros);
  if (!g.ok) {
    if (g.erro === "indisponivel") return semMigration(requestId);
    if (g.erro === "erro_dados") {
      return fail("internal_error", "Não consegui montar os dados do relatório agora.", 500, { requestId });
    }
    if (g.erro === "sem_sugestoes") {
      return fail("sem_sugestoes", "A IA não devolveu nenhuma sugestão válida. Tente de novo.", 422, { requestId });
    }
    return fail("ia_falhou", "A IA não respondeu agora. Tente de novo em instantes.", 502, { requestId });
  }

  const { data: gravada, error } = await admin
    .from("service_report_suggestions")
    .insert({
      organization_id: orgId,
      periodo_from: new Date(filtros.from).toISOString(),
      periodo_to: new Date(filtros.to).toISOString(),
      filtros: filtrosGravaveis(filtros),
      itens: g.itens,
      modelo: modelo.modelId,
      input_tokens: g.inputTokens,
      output_tokens: g.outputTokens,
      cost_usd_micros: null, // sem tabela de preço por modelo no repo
      created_by: userId,
    })
    .select(COLUNAS)
    .single();
  if (error || !gravada) {
    if (tabelaInexistente(error)) return semMigration(requestId);
    logger.warn("[relatorio-sugestoes] gravação falhou", { organization_id: orgId, code: error?.code });
    return fail("internal_error", "Não consegui guardar as sugestões agora.", 500, { requestId });
  }

  await audit({
    action: "report.suggestions_generated",
    actorUserId: userId,
    organizationId: orgId,
    resourceType: "reports",
    resourceId: (gravada as Linha).id,
    requestId,
    metadata: {
      itens: g.itens.length,
      modelo: modelo.modelId,
      input_tokens: g.inputTokens,
      output_tokens: g.outputTokens,
    },
  });

  return ok(publica(gravada as Linha), { requestId, meta: metaDoRelatorio(ctx) });
}
