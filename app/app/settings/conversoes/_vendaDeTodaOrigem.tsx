"use client";

/**
 * "Enviar para a Meta as vendas de outras origens" — desligada por padrão.
 * Salva no clique. Regra em `lib/conversoes/venda-de-toda-origem-na-meta.ts`.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirVendaDeTodaOrigem } from "@/app/actions/settings/definirVendaDeTodaOrigem";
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

export function VendaDeTodaOrigem({ ligada, idioma }: { ligada: boolean; idioma: Idioma }) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [valor, setValor] = useState(ligada);
  const [isPending, startTransition] = useTransition();

  function mudar(novo: boolean) {
    setValor(novo);
    startTransition(async () => {
      const r = await definirVendaDeTodaOrigem(novo);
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
          <Label htmlFor="meta_all_origins">{t("Enviar para a Meta as vendas de outras origens")}</Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "Negócio ganho de quem NÃO veio de anúncio da Meta (veio do Google, direto pelo WhatsApp ou sem origem) também é enviado à Meta como Compra, com o valor e o telefone do cliente criptografado. A Meta recebe a origem verdadeira em lead_origin, para você separar no Gerenciador de Eventos; aqui no CRM a venda continua com a origem real. A venda pode aparecer no painel do Google e no da Meta. Vem desligado: ligue só se a sua política de privacidade cobre esse uso.",
            )}
          </p>
        </div>
        <Switch
          id="meta_all_origins"
          checked={valor}
          disabled={isPending}
          onCheckedChange={mudar}
        />
      </div>
    </Card>
  );
}
