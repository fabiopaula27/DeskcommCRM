"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { ListaDeLinks } from "@/components/contacts/ListaDeLinks";
import { useT } from "@/hooks/i18n/useT";
import type { Lead } from "@/lib/types/leads";
import { EnvelopeSimple, WhatsappLogo } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

interface Props {
  lead: Pick<Lead, "contact_phone" | "contact_email" | "contact_links"> &
    Partial<Pick<Lead, "contact_id" | "conversa">>;
}

const BOLINHA =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

/**
 * Os canais do CONTATO no card do funil, como ícones de ação:
 *  - WhatsApp (só com telefone): abre a conversa no Inbox; sem conversa ainda,
 *    abre uma pela mesma rota do "Abrir conversa" (open-with-contact).
 *  - E-mail (só com e-mail): `mailto:` — abre o programa de e-mail.
 * Mais os links (Instagram, site…). Some por inteiro quando não há nada.
 *
 * Todo clique para a propagação: o card inteiro abre o dossiê.
 */
export function ContatoNoCard({ lead }: Props) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [abrindo, setAbrindo] = useState(false);
  const telefone = lead.contact_phone?.trim() || null;
  const email = lead.contact_email?.trim() || null;
  const links = (lead.contact_links ?? []).filter(({ href }) => /^https?:\/\//i.test(href));

  if (!telefone && !email && links.length === 0) return null;

  async function abrirWhatsapp() {
    const id = lead.conversa?.id;
    if (id) {
      router.push(`/app/inbox?id=${id}`);
      return;
    }
    if (abrindo || !telefone) return;
    setAbrindo(true);
    try {
      const res = await fetch("/api/v1/conversations/open-with-contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact_id: lead.contact_id || undefined, phone_number: telefone }),
      });
      const json = (await res.json()) as { data?: { conversation_id: string }; error?: { message?: string } };
      if (!res.ok || !json.data?.conversation_id) {
        throw new Error(json.error?.message ?? t("Não foi possível abrir a conversa."));
      }
      await qc.invalidateQueries({ queryKey: ["board"] });
      router.push(`/app/inbox?id=${json.data.conversation_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? t(err.message) : t("Não foi possível abrir a conversa."));
    } finally {
      setAbrindo(false);
    }
  }

  const parar = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div className="mt-1 space-y-1 text-xs text-text-muted" data-testid="contato-no-card">
      {(telefone || email) && (
        <div className="flex items-center gap-1.5">
          {telefone && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void abrirWhatsapp();
              }}
              onPointerDown={parar}
              disabled={abrindo}
              aria-busy={abrindo}
              aria-label={`${t("Conversar no WhatsApp")}: ${telefone}`}
              title={`${t("Conversar no WhatsApp")}: ${telefone}`}
              className={cn(
                BOLINHA,
                "border-emerald-300 bg-emerald-50 text-emerald-600 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400",
                abrindo && "cursor-wait opacity-70",
              )}
            >
              <WhatsappLogo size={15} aria-hidden />
            </button>
          )}
          {email && (
            <a
              href={`mailto:${email}`}
              onClick={parar}
              onPointerDown={parar}
              aria-label={`${t("Enviar e-mail")}: ${email}`}
              title={`${t("Enviar e-mail")}: ${email}`}
              className={cn(BOLINHA, "border-border bg-muted/40 text-text-muted hover:bg-muted hover:text-foreground")}
            >
              <EnvelopeSimple size={15} aria-hidden />
            </a>
          )}
        </div>
      )}
      {links.length > 0 && <ListaDeLinks links={links} aoClicarNoLink={(e) => e.stopPropagation()} />}
    </div>
  );
}
