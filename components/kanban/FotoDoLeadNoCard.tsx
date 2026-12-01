"use client";

/**
 * A foto do lead (puxada do WhatsApp) com o ícone do canal da conversa —
 * WhatsApp, Instagram ou Messenger — no canto. Sem foto, as iniciais.
 */
import { ChannelLogo } from "@/components/inbox/ChannelLogo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { ChannelSummary } from "@/hooks/inbox/useConversationsRealtime";
import { cn } from "@/lib/utils";

function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  return ((partes[0]?.[0] ?? "") + (partes.length > 1 ? (partes[partes.length - 1]?.[0] ?? "") : "")).toUpperCase() || "?";
}

export function FotoDoLeadNoCard({
  contactId,
  temFoto,
  nome,
  canal,
  denso = false,
}: {
  contactId: string;
  temFoto: boolean;
  nome: string;
  canal: { provider: string | null; social_platform?: string | null } | null;
  denso?: boolean;
}) {
  return (
    <div className="relative mt-0.5 shrink-0" data-testid="foto-do-lead">
      <Avatar className={denso ? "h-6 w-6" : "h-8 w-8"}>
        {temFoto ? <AvatarImage src={`/api/v1/contacts/${contactId}/avatar`} alt="" className="object-cover" /> : null}
        <AvatarFallback className="bg-surface-elevated text-[10px] font-medium text-text-muted">{iniciais(nome)}</AvatarFallback>
      </Avatar>
      {canal ? (
        <ChannelLogo
          channel={{ phone_number: null, display_name: null, ...canal } as ChannelSummary}
          size={denso ? 10 : 12}
          className={cn("absolute -bottom-1 -right-1 rounded-full bg-background ring-2 ring-background", denso ? "h-3.5 w-3.5" : "h-4 w-4")}
        />
      ) : null}
    </div>
  );
}
