import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/conversations/[id]/scheduled-messages — as mensagens agendadas desta
 *      conversa. Com `?janela_em=<ISO>`, `meta.fora_da_janela` diz se o instante cai
 *      fora da janela de disparo do canal (a MESMA régua do envio automático:
 *      `knobsDoCanal` + `janelaDeEnvioAberta`). É aviso, nunca bloqueio.
 * POST — agenda uma mensagem (agent+). O anexo, quando há, já subiu pelo
 *      `POST /conversations/[id]/media` (Storage-first) e só o caminho chega aqui.
 *
 * Org da sessão, nunca do corpo; a RLS `tenant_isolation_scheduled_messages_all`
 * cobre o resto. O envio é do cron `scheduled-messages`.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { chaveDaRequisicao, comIdempotencia } from "@/lib/api/idempotency";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { knobsDoCanal } from "@/lib/automation/janela-do-canal";
import { janelaDeEnvioAberta } from "@/lib/agent-engine/pacing/engine";
import { traduzir } from "@/lib/i18n/dicionario";
import { conferirAnexo } from "@/lib/mensagem-agendada/anexo";
import {
  COLUNAS_DA_AGENDADA,
  criarMensagemAgendadaSchema,
  instanteValido,
  STATUS_AGENDADA,
  type MensagemAgendada,
} from "@/lib/mensagem-agendada/tipos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ENDPOINT = "POST /api/v1/conversations/[id]/scheduled-messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
  }

  const supabase = await createClient();
  const { data: conversa } = await supabase
    .from("conversations")
    .select("id, channel_session_id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  const { data, error } = await supabase
    .from("scheduled_messages")
    .select(COLUNAS_DA_AGENDADA)
    .eq("organization_id", org.orgId)
    .eq("conversation_id", id)
    .order("send_at", { ascending: false })
    .limit(50);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const { data: organizacao } = await supabase
    .from("organizations")
    .select("timezone")
    .eq("id", org.orgId)
    .maybeSingle();

  let foraDaJanela: boolean | null = null;
  const janelaEm = req.nextUrl.searchParams.get("janela_em");
  const sessao = (conversa as { channel_session_id?: string | null }).channel_session_id;
  if (janelaEm && sessao && Number.isFinite(new Date(janelaEm).getTime())) {
    const knobs = await knobsDoCanal(supabase, org.orgId, sessao).catch(() => null);
    if (knobs) foraDaJanela = !janelaDeEnvioAberta(new Date(janelaEm), knobs);
  }

  return ok((data ?? []) as MensagemAgendada[], {
    requestId,
    meta: {
      timezone: (organizacao as { timezone?: string | null } | null)?.timezone ?? null,
      fora_da_janela: foraDaJanela,
    },
  });
}

export async function POST(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
  }

  const chave = chaveDaRequisicao(req);
  if (chave !== null && !z.string().uuid().safeParse(chave).success) {
    return fail("validation_error", "Idempotency-Key deve ser UUID", 400, { requestId });
  }

  const raw = await req.json().catch(() => null);
  const parsed = criarMensagemAgendadaSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const input = parsed.data;
  if (!instanteValido(input.send_at)) {
    return fail("validation_failed", t("Escolha uma data e hora no futuro."), 422, { requestId });
  }

  const supabase = await createClient();
  const { data: conversa } = await supabase
    .from("conversations")
    .select("id, contact_id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  // A sessão só LÊ a tabela (migration 9144): a escrita é daqui, com o cliente
  // admin e a org da sessão — nunca do corpo.
  const admin = createAdminClient();

  // O anexo é conferido no Storage: caminho da conversa, objeto existente, mime e
  // tamanho do PRÓPRIO objeto pela allowlist do upload (o corpo não decide).
  let anexo: { mime: string; size: number } | null = null;
  if (input.attachment_path) {
    const conferido = await conferirAnexo(admin, input.attachment_path, org.orgId, id);
    if (!conferido.ok) return fail("validation_failed", t(conferido.mensagem), 422, { requestId });
    anexo = { mime: conferido.mime, size: conferido.size };
  }

  const criar = async (): Promise<MensagemAgendada> => {
    const { data, error } = await admin
      .from("scheduled_messages")
      .insert({
        organization_id: org.orgId,
        conversation_id: id,
        contact_id: (conversa as { contact_id: string }).contact_id,
        created_by: user.id,
        body: input.body,
        attachment_path: input.attachment_path ?? null,
        attachment_mime: anexo?.mime ?? null,
        attachment_name: input.attachment_path ? (input.attachment_name ?? null) : null,
        attachment_size_bytes: anexo?.size ?? null,
        send_at: new Date(input.send_at).toISOString(),
        status: STATUS_AGENDADA.agendada,
      })
      .select(COLUNAS_DA_AGENDADA)
      .single();
    if (error || !data) throw new Error(error?.message ?? "insert_failed");
    void audit({
      action: "scheduled_message.created",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "scheduled_message",
      resourceId: (data as MensagemAgendada).id,
      requestId,
      metadata: { conversation_id: id, send_at: input.send_at, com_anexo: !!input.attachment_path },
    });
    return data as MensagemAgendada;
  };

  try {
    if (chave === null) return ok(await criar(), { status: 201, requestId });
    const desfecho = await comIdempotencia({
      db: supabase,
      organizationId: org.orgId,
      endpoint: ENDPOINT,
      chave,
      corpo: { ...input, conversation_id: id },
      executar: async () => ({ resposta: await criar(), status: 201 }),
    });
    if (desfecho.tipo === "conflito") {
      return fail("idempotency_conflict", t("Esta chave de idempotência já foi usada com outro conteúdo."), 409, { requestId });
    }
    if (desfecho.tipo === "em_curso") {
      return fail("idempotency_in_progress", t("A mesma requisição ainda está em curso. Tente de novo em instantes."), 409, { requestId });
    }
    return ok(desfecho.resposta, { status: 201, requestId });
  } catch (err) {
    return fail("internal_error", err instanceof Error ? err.message : "insert_failed", 500, { requestId });
  }
}
