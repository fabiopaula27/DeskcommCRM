"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

export interface ProvedorDaIa {
  id: string;
  rotulo: string;
  modelos: Array<{ model_id: string; display_name: string }>;
}

/**
 * A aba IA (spec 2026-12-29-ia-padrao-da-organizacao): o provedor + modelo que
 * os agentes no "Padrão da organização" usam, pagos pelos tokens do plano.
 * Só aparecem provedores com chave NA INSTALAÇÃO.
 */
export function IaPadraoDasEmpresas({
  provedores,
  atual,
}: {
  provedores: ProvedorDaIa[];
  atual: { provider: string; model: string } | null;
}) {
  const t = useT();
  const router = useRouter();
  const [provider, setProvider] = useState(atual?.provider ?? "");
  const [model, setModel] = useState(atual?.model ?? "");
  const [ocupado, setOcupado] = useState(false);
  const modelos = provedores.find((p) => p.id === provider)?.modelos ?? [];

  async function salvar() {
    setOcupado(true);
    try {
      await apiClient.put("/api/v1/admin/cobranca/ia", { provider, model });
      toast.success(t("IA padrão salva."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setOcupado(false);
    }
  }

  async function apagar() {
    setOcupado(true);
    try {
      await apiClient.delete("/api/v1/admin/cobranca/ia");
      setProvider("");
      setModel("");
      toast.success(t("IA padrão removida."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Card className="max-w-2xl space-y-4 p-6">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{t("IA padrão das empresas")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Usada pelos agentes marcados como 'Padrão da organização' e paga pelos tokens do plano.")}
        </p>
      </div>
      {provedores.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("Nenhuma empresa de IA tem chave nesta instalação. Cadastre a chave em Configuração para poder escolher a IA padrão.")}
        </p>
      ) : (
        <>
          <div className="space-y-1">
            <Label htmlFor="ia-padrao-provedor">{t("Empresa de IA")}</Label>
            <Select
              value={provider}
              onValueChange={(v) => {
                setProvider(v);
                setModel("");
              }}
            >
              <SelectTrigger id="ia-padrao-provedor" className="w-72">
                <SelectValue placeholder={t("Escolha a empresa de IA")} />
              </SelectTrigger>
              <SelectContent>
                {provedores.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.rotulo}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ia-padrao-modelo">{t("Modelo")}</Label>
            <Select value={model} onValueChange={setModel} disabled={!provider}>
              <SelectTrigger id="ia-padrao-modelo" className="w-72">
                <SelectValue placeholder={t("Escolha o modelo")} />
              </SelectTrigger>
              <SelectContent>
                {modelos.map((m) => (
                  <SelectItem key={m.model_id} value={m.model_id}>
                    {m.display_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={ocupado || !provider || !model} onClick={() => void salvar()}>
              {t("Salvar IA padrão")}
            </Button>
            {atual && (
              <Button variant="outline" disabled={ocupado} onClick={() => void apagar()}>
                {t("Remover IA padrão")}
              </Button>
            )}
          </div>
          {atual && (
            <p className="text-xs text-muted-foreground">
              {t("Sem IA padrão, os agentes no padrão da organização param de responder e a empresa recebe um aviso.")}
            </p>
          )}
        </>
      )}
    </Card>
  );
}
