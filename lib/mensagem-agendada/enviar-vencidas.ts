/**
 * O ENVIO DAS MENSAGENS AGENDADAS VENCIDAS — o corpo do cron `scheduled-messages`.
 *
 * - **Uma linha sai no máximo uma vez.** A reivindicação é um CAS de status
 *   (`scheduled` → `sending`, filtrado por `status = 'scheduled'`): duas rodadas
 *   concorrentes leem a mesma linha, só a primeira a atualiza, a segunda recebe
 *   zero linhas e pula.
 * - **A porta é a do Inbox.** `sendMessageHandler` com o ator HUMANO que agendou —
 *   bloqueio/opt-out, contato pessoal, número do vendedor, canal e transporte
 *   (WAHA/Meta/Evolution) valem como se a pessoa tivesse digitado. Antes, o mesmo
 *   espaçamento anti-ban dos envios automáticos (`espacarEnvio`).
 * - **Se o cliente respondeu antes, envia mesmo assim** (decisão do dono do produto).
 * - **Falha não se repete sozinha.** Vira `failed` com o motivo e um aviso na
 *   Central (`scheduled_message_failed`). Reenviar sem saber a causa arrisca o
 *   envio em dobro — mesma regra do `recover-stuck-messages`.
 * - **Organização parada não envia**: fica de fora da varredura
 *   (`idsDeOrgsParadas`); se parar no meio da rodada, a linha volta a `scheduled`
 *   e sai quando a organização voltar.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { logger } from "@/lib/logger";
import { idsDeOrgsParadas, OrgNaoOperanteError } from "@/lib/organizacao/operante";

import {
  COLUNAS_DA_AGENDADA,
  KIND_DO_AVISO_DE_FALHA,
  STATUS_AGENDADA,
  tipoDoAnexo,
  type MensagemAgendada,
} from "./tipos";

/** Teto por rodada: a rodada é de minuto e cada envio espera o ritmo do canal. */
export const LIMITE_POR_RODADA = 30;

export interface EntradaDoEnvio {
  conversation_id: string;
  type: "text" | "image" | "video" | "audio" | "document";
  body: string;
  media_storage_path?: string;
  media_mime?: string;
  media_size_bytes?: number;
}

export interface DepsDoEnvio {
  admin: SupabaseClient;
  /** A porta de saída do Inbox, já com o ator humano. */
  enviar: (
    organizationId: string,
    userId: string,
    input: EntradaDoEnvio,
    requestId: string,
  ) => Promise<{ id: string; status: string; error_message?: string | null }>;
  espacar: (channelSessionId: string) => Promise<void>;
  agora?: () => Date;
}

export interface ResultadoDaRodada {
  examinadas: number;
  enviadas: number;
  falhas: number;
  /** Linhas presas em `sending` além do prazo, fechadas como falha nesta rodada. */
  interrompidas: number;
}

/** Depois disto em `sending`, o processo que reivindicou a linha morreu no meio. */
export const PRESA_APOS_MS = 10 * 60_000;
export const MOTIVO_INTERROMPIDO = "envio interrompido";

function motivoDoErro(err: unknown): string {
  if (err instanceof ApiError) return err.message || err.code;
  if (err instanceof Error) return err.message;
  return String(err);
}

async function avisarFalha(admin: SupabaseClient, linha: Pick<MensagemAgendada, "id" | "organization_id" | "conversation_id">, erro: string): Promise<void> {
  const { error: avisoErr } = await admin.from("agent_inbox_items").insert({
    organization_id: linha.organization_id,
    kind: KIND_DO_AVISO_DE_FALHA,
    severity: "warn",
    title: "Uma mensagem agendada não foi enviada",
    body: `Motivo: ${erro}. Nada foi reenviado automaticamente — agende de novo pela conversa se ainda fizer sentido. (ref. ${linha.id})`,
    ref_kind: "conversation",
    ref_id: linha.conversation_id,
  });
  if (avisoErr) {
    logger.error("[scheduled-messages] aviso na Central falhou", { id: linha.id, error: avisoErr.message });
  }
}

async function marcarFalha(admin: SupabaseClient, linha: MensagemAgendada, motivo: string): Promise<void> {
  const erro = motivo.slice(0, 500);
  const { error } = await admin
    .from("scheduled_messages")
    .update({ status: STATUS_AGENDADA.falhou, error: erro, updated_at: new Date().toISOString() })
    .eq("id", linha.id)
    .eq("organization_id", linha.organization_id)
    .eq("status", STATUS_AGENDADA.enviando);
  if (error) logger.error("[scheduled-messages] falha ao marcar failed", { id: linha.id, error: error.message });
  await avisarFalha(admin, linha, erro);
}

/**
 * Linha em `sending` há mais de PRESA_APOS_MS: o processo morreu entre a
 * reivindicação e o desfecho. Vira `failed` com aviso — NUNCA volta a
 * `scheduled`: não se sabe se o canal chegou a enviar, e o envio em dobro é
 * pior que o não-envio (mesma doutrina do `recover-stuck-messages`).
 */
async function fecharPresas(admin: SupabaseClient, agora: Date): Promise<number> {
  const corte = new Date(agora.getTime() - PRESA_APOS_MS).toISOString();
  const { data, error } = await admin
    .from("scheduled_messages")
    .update({ status: STATUS_AGENDADA.falhou, error: MOTIVO_INTERROMPIDO, updated_at: agora.toISOString() })
    .eq("status", STATUS_AGENDADA.enviando)
    .lt("attempted_at", corte)
    .select("id, organization_id, conversation_id");
  if (error) throw new Error(`scheduled_messages presas: ${error.message}`);
  const presas = (data ?? []) as Array<Pick<MensagemAgendada, "id" | "organization_id" | "conversation_id">>;
  for (const linha of presas) await avisarFalha(admin, linha, MOTIVO_INTERROMPIDO);
  return presas.length;
}


/**
 * O desfecho de SUCESSO vence a varredura de presas. Se o envio demorou além de
 * PRESA_APOS_MS, outra rodada já fechou a linha como `failed`/"envio
 * interrompido" e abriu aviso — mas a mensagem SAIU. Então: primeiro o CAS normal
 * (`sending` → `sent`); com zero linhas, o mesmo `sent` sobre a falha da
 * varredura (e só sobre ela: o motivo é a marca) e o aviso dela é resolvido.
 * Zero linhas nas duas é registrado — a tela pode estar dizendo o contrário do
 * que aconteceu.
 */
async function marcarEnviada(
  admin: SupabaseClient,
  linha: MensagemAgendada,
  messageId: string,
  requestId: string,
): Promise<void> {
  const agora = new Date().toISOString();
  const enviada = { status: STATUS_AGENDADA.enviada, sent_message_id: messageId, error: null, updated_at: agora };
  const { data: normal, error: errNormal } = await admin
    .from("scheduled_messages")
    .update(enviada)
    .eq("id", linha.id)
    .eq("organization_id", linha.organization_id)
    .eq("status", STATUS_AGENDADA.enviando)
    .select("id")
    .maybeSingle();
  if (errNormal) logger.error("[scheduled-messages] falha ao marcar sent", { id: linha.id, error: errNormal.message, requestId });
  if (normal) return;

  const { data: corrigida, error: errCorrigida } = await admin
    .from("scheduled_messages")
    .update(enviada)
    .eq("id", linha.id)
    .eq("organization_id", linha.organization_id)
    .eq("status", STATUS_AGENDADA.falhou)
    .eq("error", MOTIVO_INTERROMPIDO)
    .select("id")
    .maybeSingle();
  if (errCorrigida) {
    logger.error("[scheduled-messages] falha ao corrigir para sent", { id: linha.id, error: errCorrigida.message, requestId });
  }
  if (!corrigida) {
    logger.warn("[scheduled-messages] mensagem saiu mas a linha não foi marcada sent (0 linhas)", {
      id: linha.id,
      organization_id: linha.organization_id,
      message_id: messageId,
      requestId,
    });
    return;
  }
  const { error: errAviso } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved", resolved_at: agora })
    .eq("organization_id", linha.organization_id)
    .eq("kind", KIND_DO_AVISO_DE_FALHA)
    .eq("ref_id", linha.conversation_id)
    .eq("status", "open")
    .like("body", `%(ref. ${linha.id})%`);
  if (errAviso) logger.error("[scheduled-messages] aviso não resolvido", { id: linha.id, error: errAviso.message, requestId });
}

export async function enviarAgendadasVencidas(deps: DepsDoEnvio, requestId: string): Promise<ResultadoDaRodada> {
  const { admin } = deps;
  const agora = (deps.agora ?? (() => new Date()))();

  // Antes da varredura: fecha as presas de rodadas que morreram no meio.
  const interrompidas = await fecharPresas(admin, agora);

  const paradas = await idsDeOrgsParadas(admin);
  let consulta = admin
    .from("scheduled_messages")
    .select(COLUNAS_DA_AGENDADA)
    .eq("status", STATUS_AGENDADA.agendada)
    .lte("send_at", agora.toISOString());
  if (paradas.length > 0) consulta = consulta.not("organization_id", "in", `(${paradas.join(",")})`);
  const { data, error } = await consulta.order("send_at", { ascending: true }).limit(LIMITE_POR_RODADA);
  if (error) throw new Error(`scheduled_messages: ${error.message}`);

  const linhas = (data ?? []) as MensagemAgendada[];
  let enviadas = 0;
  let falhas = 0;

  for (const linha of linhas) {
    // O CAS É a reivindicação: só quem ainda vê `scheduled` processa a linha.
    const { data: reivindicada, error: casErr } = await admin
      .from("scheduled_messages")
      .update({ status: STATUS_AGENDADA.enviando, attempted_at: agora.toISOString(), updated_at: agora.toISOString() })
      .eq("id", linha.id)
      .eq("organization_id", linha.organization_id)
      .eq("status", STATUS_AGENDADA.agendada)
      .select("id")
      .maybeSingle();
    if (casErr) throw new Error(`scheduled_messages claim: ${casErr.message}`);
    if (!reivindicada) continue;

    if (!linha.created_by) {
      await marcarFalha(admin, linha, "Quem agendou não está mais na organização.");
      falhas += 1;
      continue;
    }

    try {
      const { data: conversa } = await admin
        .from("conversations")
        .select("channel_session_id")
        .eq("id", linha.conversation_id)
        .eq("organization_id", linha.organization_id)
        .maybeSingle();
      const sessao = (conversa as { channel_session_id?: string | null } | null)?.channel_session_id;
      if (sessao) await deps.espacar(sessao);

      const entrada: EntradaDoEnvio = linha.attachment_path && linha.attachment_mime
        ? {
            conversation_id: linha.conversation_id,
            type: tipoDoAnexo(linha.attachment_mime),
            body: linha.body,
            media_storage_path: linha.attachment_path,
            media_mime: linha.attachment_mime,
            ...(linha.attachment_size_bytes ? { media_size_bytes: Number(linha.attachment_size_bytes) } : {}),
          }
        : { conversation_id: linha.conversation_id, type: "text", body: linha.body };

      const mensagem = await deps.enviar(linha.organization_id, linha.created_by, entrada, `${requestId}:${linha.id}`);
      if (mensagem.status === "failed") {
        await marcarFalha(admin, linha, mensagem.error_message ?? "O canal recusou o envio.");
        falhas += 1;
        continue;
      }
      await marcarEnviada(admin, linha, mensagem.id, requestId);
      enviadas += 1;
    } catch (err) {
      if (err instanceof OrgNaoOperanteError) {
        // A organização parou no meio da rodada: a linha volta e sai quando ela voltar.
        await admin
          .from("scheduled_messages")
          .update({ status: STATUS_AGENDADA.agendada, updated_at: new Date().toISOString() })
          .eq("id", linha.id)
          .eq("organization_id", linha.organization_id)
          .eq("status", STATUS_AGENDADA.enviando);
        continue;
      }
      logger.warn("[scheduled-messages] envio recusado", {
        id: linha.id,
        organization_id: linha.organization_id,
        error: motivoDoErro(err),
        requestId,
      });
      await marcarFalha(admin, linha, motivoDoErro(err));
      falhas += 1;
    }
  }

  return { examinadas: linhas.length, enviadas, falhas, interrompidas };
}
