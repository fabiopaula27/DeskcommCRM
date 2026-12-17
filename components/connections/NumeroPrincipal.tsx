"use client";
// Peças do número principal usadas pelos dois cartões de conexão por QR
// (servidor de WhatsApp padrão e Evolution): o selo, o botão de marcar e o
// bloco "Assumir os serviços de …".
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import { channelLabel, type ChannelSession } from "@/hooks/channels/useChannelSessions";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

function errMsg(err: unknown, fallback: string, t: (texto: string) => string): string {
  return err instanceof ApiError && err.message ? t(err.message) : t(fallback);
}

export function SeloPrincipal({ canal }: { canal: ChannelSession }) {
  const t = useT();
  if (!canal.is_principal) return null;
  return (
    <Badge variant="success" className="shrink-0">
      {t("Principal")}
    </Badge>
  );
}

/** "Marcar como principal": some quando a conexão já é a principal. */
export function BotaoMarcarPrincipal({ canal, onDone }: { canal: ChannelSession; onDone: () => void }) {
  const t = useT();
  const [enviando, setEnviando] = useState(false);
  if (canal.is_principal) return null;
  async function marcar() {
    setEnviando(true);
    try {
      await apiClient.post(`/api/v1/channel-sessions/${canal.id}/principal`, { principal: true });
      onDone();
    } catch (err) {
      toast.error(errMsg(err, "Não foi possível marcar como principal.", t));
    } finally {
      setEnviando(false);
    }
  }
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={enviando}
      aria-label={`${t("Marcar como principal")} ${channelLabel(canal, t)}`}
      onClick={() => void marcar()}
    >
      {t("Marcar como principal")}
    </Button>
  );
}

interface ConexaoAssumivel {
  id: string;
  phone_number: string | null;
  label: string | null;
}

/**
 * "Assumir os serviços de {número}" — numa conexão que envia, move para ela o que
 * ficou preso a uma conexão ARQUIVADA (lembretes, avisos, automações, campanhas,
 * agentes e conversas). Só aparece quando a rota lista alguma arquivada; a rota
 * é só de admin, então o 403 (ou qualquer falha da consulta) apenas esconde o
 * bloco — nunca vira erro na tela.
 */
export function AssumirServicos({ canal, onDone }: { canal: ChannelSession; onDone: () => void }) {
  const t = useT();
  const [alvo, setAlvo] = useState<ConexaoAssumivel | null>(null);
  const [enviando, setEnviando] = useState(false);
  const consulta = useQuery({
    queryKey: ["channel-session-assumiveis", canal.id],
    queryFn: () =>
      apiClient.get<{ data: { assumiveis: ConexaoAssumivel[] } }>(
        `/api/v1/channel-sessions/${canal.id}/assumir`,
      ),
    retry: false,
  });
  const assumiveis = consulta.data?.data?.assumiveis ?? [];
  if (assumiveis.length === 0) return null;
  const rotulo = (a: ConexaoAssumivel) => a.phone_number || a.label || t("Número sem nome");

  async function confirmar() {
    if (!alvo) return;
    setEnviando(true);
    try {
      await apiClient.post(`/api/v1/channel-sessions/${canal.id}/assumir`, { de: alvo.id });
      toast.success(t("Serviços transferidos."));
      setAlvo(null);
      onDone();
      void consulta.refetch();
    } catch (err) {
      toast.error(errMsg(err, "Não foi possível transferir os serviços.", t));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border p-2">
      {assumiveis.map((a) => (
        <Button key={a.id} variant="outline" size="sm" onClick={() => setAlvo(a)}>
          {`${t("Assumir os serviços de")} ${rotulo(a)}`}
        </Button>
      ))}
      <Dialog open={alvo !== null} onOpenChange={(aberto) => !aberto && !enviando && setAlvo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{alvo ? `${t("Assumir os serviços de")} ${rotulo(alvo)}` : ""}</DialogTitle>
            <DialogDescription>
              {alvo
                ? `${t("Os lembretes da agenda, avisos, automações, campanhas, agentes e conversas de")} ${rotulo(alvo)} ${t("passam a usar este número.")}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" disabled={enviando} onClick={() => setAlvo(null)}>
              {t("Cancelar")}
            </Button>
            <Button size="sm" disabled={enviando} onClick={() => void confirmar()}>
              {t("Assumir")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
