"use client";

/**
 * Os canais da organização no topo: um ícone por número/conta de Conexões, com
 * bolinha verde (conectado) ou vermelha. Passar o mouse diz o nome e o estado;
 * clicar leva a Conexões. Mesma lista da barra lateral (`useChannelSessions`),
 * já filtrada pela org na rota — nada novo no servidor.
 */
import Link from "next/link";

import { channelLabel, useChannelSessions, type ChannelSession } from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";
import { channelBrand } from "@/lib/channels/presentation";
import { ChatCircle, InstagramLogo, MessengerLogo, WhatsappLogo } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const MARCAS = {
  whatsapp: { Icon: WhatsappLogo, cor: "text-[#128c4a] dark:text-[#25d366]" },
  instagram: { Icon: InstagramLogo, cor: "text-[#c13584] dark:text-[#f472b6]" },
  messenger: { Icon: MessengerLogo, cor: "text-[#0866ff] dark:text-[#60a5fa]" },
  unknown: { Icon: ChatCircle, cor: "text-muted-foreground" },
} as const;

function plataforma(s: ChannelSession): string | null {
  const p = s.metadata?.social_platform;
  return typeof p === "string" ? p : null;
}

export function CanaisNoTopo() {
  const t = useT();
  const { data } = useChannelSessions({ refetchInterval: 60_000 });
  const canais = data ?? [];
  if (canais.length === 0) return null;

  return (
    <div className="hidden items-center gap-1 md:flex" aria-label={t("Canais")}>
      {canais.map((c) => {
        const { Icon, cor } = MARCAS[channelBrand({ provider: c.provider, social_platform: plataforma(c) })];
        const conectado = c.status === "WORKING";
        const texto = `${channelLabel(c, t)}: ${conectado ? t("conectado") : t("desconectado")}`;
        return (
          <Link
            key={c.id}
            href="/app/connections"
            aria-label={texto}
            title={texto}
            className={cn("relative inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted", cor)}
          >
            <Icon size={20} weight="fill" aria-hidden />
            <span
              aria-hidden
              className={cn(
                "absolute bottom-1 right-1 h-2 w-2 rounded-full ring-2 ring-background",
                conectado ? "bg-green-500" : "bg-red-500",
              )}
            />
          </Link>
        );
      })}
    </div>
  );
}
