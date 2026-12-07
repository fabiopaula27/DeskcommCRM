"use client";

/**
 * "Enviar ao Google as vendas sem clique, pelo telefone" — desligada por padrão.
 * Salva no clique. Regra em `lib/conversoes/venda-sem-clique-no-google.ts`.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirVendaSemCliqueGoogle } from "@/app/actions/settings/definirVendaSemCliqueGoogle";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const ERRO: Record<string, string> = {
  unauthenticated: "Sua sessão expirou. Entre de novo.",
  forbidden_tenant: "Você não está em nenhuma organização ativa.",
  forbidden_role: "Só um administrador da organização pode mudar esta conexão.",
  mfa_required: "Confirme o segundo fator para salvar esta mudança.",
};

export function VendaSemCliqueGoogle({ ligada, idioma }: { ligada: boolean; idioma: Idioma }) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [valor, setValor] = useState(ligada);
  const [isPending, startTransition] = useTransition();

  function mudar(novo: boolean) {
    setValor(novo);
    startTransition(async () => {
      const r = await definirVendaSemCliqueGoogle(novo);
      if (r.ok) {
        toast.success(t("Conexão salva."));
        router.refresh();
        return;
      }
      setValor(!novo);
      toast.error(t(ERRO[r.error] ?? "Não consegui salvar agora."));
    });
  }

  return (
    <Card className="p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="google_by_phone">{t("Enviar ao Google as vendas sem clique, pelo telefone")}</Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "Negócio ganho de quem chegou SEM o clique do Google (veio da Meta, direto pelo WhatsApp ou sem origem) também vai ao Google Ads, só com o telefone do cliente criptografado (conversões otimizadas para leads). O Google casa com quem clicou num anúncio dele e descarta o resto. Precisa de: \"Conversões otimizadas para leads\" ligadas no Google Ads e \"Enviar o telefone do contato criptografado\" ligado acima. Vem desligado: ligue só se a sua política de privacidade cobre esse uso.",
            )}
          </p>
        </div>
        <Switch
          id="google_by_phone"
          checked={valor}
          disabled={isPending}
          onCheckedChange={mudar}
        />
      </div>
    </Card>
  );
}
