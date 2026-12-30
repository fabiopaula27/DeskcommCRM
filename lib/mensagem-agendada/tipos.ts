/**
 * MENSAGEM AGENDADA NA CONVERSA (migration 9144).
 *
 * O vocabulário de `scheduled_messages.status` tem CHECK no banco; esta lista é o
 * espelho no TypeScript. Quem escreve status usa estas constantes, nunca literal.
 */
import { z } from "zod";

export const STATUS_AGENDADA = {
  agendada: "scheduled",
  enviando: "sending",
  enviada: "sent",
  falhou: "failed",
  cancelada: "cancelled",
} as const;

export type StatusDaAgendada = (typeof STATUS_AGENDADA)[keyof typeof STATUS_AGENDADA];

export const STATUS_DA_AGENDADA: readonly StatusDaAgendada[] = Object.values(STATUS_AGENDADA);

/** Rótulo de tela (chave de i18n) por status. */
export const ROTULO_DO_STATUS: Record<StatusDaAgendada, string> = {
  scheduled: "Agendada",
  sending: "Enviando",
  sent: "Enviada",
  failed: "Falhou",
  cancelled: "Cancelada",
};

/** O mesmo teto do popup e do CHECK `scheduled_messages_body_tamanho`. */
export const LIMITE_DO_TEXTO = 1000;

export const KIND_DO_AVISO_DE_FALHA = "scheduled_message_failed" as const;

export const criarMensagemAgendadaSchema = z
  .object({
    body: z.string().trim().min(1).max(LIMITE_DO_TEXTO),
    send_at: z.string().datetime({ offset: true }),
    attachment_path: z.string().min(1).max(500).optional(),
    attachment_mime: z.string().min(1).max(200).optional(),
    attachment_name: z.string().min(1).max(255).optional(),
    attachment_size_bytes: z.number().int().positive().optional(),
  })
  .strict()
  .refine((v) => (v.attachment_path === undefined) === (v.attachment_mime === undefined), {
    message: "attachment_path e attachment_mime andam juntos",
    path: ["attachment_mime"],
  });

export type CriarMensagemAgendada = z.infer<typeof criarMensagemAgendadaSchema>;

/** O tipo de mensagem do envio a partir do mime do anexo — o mesmo corte do upload. */
export function tipoDoAnexo(mime: string): "image" | "video" | "audio" | "document" {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "document";
}

/** Futuro com folga mínima: agendar para "agora" é enviar, não agendar. */
export const FOLGA_MINIMA_MS = 60_000;

export function instanteValido(sendAt: string, agora: Date = new Date()): boolean {
  const t = new Date(sendAt).getTime();
  return Number.isFinite(t) && t >= agora.getTime() + FOLGA_MINIMA_MS;
}

export interface MensagemAgendada {
  id: string;
  organization_id: string;
  conversation_id: string;
  contact_id: string;
  created_by: string | null;
  body: string;
  attachment_path: string | null;
  attachment_mime: string | null;
  attachment_name: string | null;
  attachment_size_bytes: number | null;
  send_at: string;
  status: StatusDaAgendada;
  error: string | null;
  sent_message_id: string | null;
  created_at: string;
}

export const COLUNAS_DA_AGENDADA =
  "id, organization_id, conversation_id, contact_id, created_by, body, attachment_path, attachment_mime, attachment_name, attachment_size_bytes, send_at, status, error, sent_message_id, created_at";
