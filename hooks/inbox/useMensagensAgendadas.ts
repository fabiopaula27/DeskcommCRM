"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { MensagemAgendada } from "@/lib/mensagem-agendada/tipos";

export const chaveDasAgendadas = (conversationId: string) => ["scheduled-messages", conversationId] as const;

interface Lista {
  data: MensagemAgendada[];
  meta?: { timezone?: string | null; fora_da_janela?: boolean | null };
}

/** As mensagens agendadas da conversa (lista abaixo do formulário). */
export function useMensagensAgendadas(conversationId: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: chaveDasAgendadas(conversationId),
    queryFn: async () => apiClient.get<Lista>(`/api/v1/conversations/${conversationId}/scheduled-messages`),
    // O cron envia sozinho: a lista se atualiza enquanto o popup está aberto.
    refetchInterval: enabled ? 30_000 : false,
  });
}

/** O instante cai fora da janela de disparo do canal? `null` = não há janela a consultar. */
export function useForaDaJanela(conversationId: string, instanteIso: string | null) {
  return useQuery({
    enabled: instanteIso !== null,
    queryKey: ["scheduled-messages", conversationId, "janela", instanteIso],
    queryFn: async () =>
      apiClient.get<Lista>(
        `/api/v1/conversations/${conversationId}/scheduled-messages?janela_em=${encodeURIComponent(instanteIso ?? "")}`,
      ),
    select: (res) => res.meta?.fora_da_janela ?? null,
    staleTime: 60_000,
  });
}

export interface NovaAgendada {
  body: string;
  send_at: string;
  attachment_path?: string;
  attachment_mime?: string;
  attachment_name?: string;
  attachment_size_bytes?: number;
}

export function useAgendarMensagem(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { nova: NovaAgendada; idempotencyKey: string }) =>
      apiClient.post<{ data: MensagemAgendada }>(
        `/api/v1/conversations/${conversationId}/scheduled-messages`,
        args.nova,
        { idempotencyKey: args.idempotencyKey },
      ),
    onError: showApiError,
    onSuccess: () => qc.invalidateQueries({ queryKey: chaveDasAgendadas(conversationId) }),
  });
}

export function useCancelarAgendada(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => apiClient.delete<void>(`/api/v1/scheduled-messages/${id}`),
    onError: showApiError,
    onSuccess: () => qc.invalidateQueries({ queryKey: chaveDasAgendadas(conversationId) }),
  });
}

/** Abre o anexo numa aba nova pela URL assinada (curta). */
export async function abrirAnexoDaAgendada(id: string): Promise<void> {
  try {
    const res = await apiClient.get<{ data: { url: string } }>(`/api/v1/scheduled-messages/${id}/attachment`);
    window.open(res.data.url, "_blank", "noopener,noreferrer");
  } catch (err) {
    showApiError(err);
  }
}
