"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { milhoesParaTokens } from "@/lib/cobranca/tokens";

/**
 * "3" → 3.000.000; "-1,5" → -1.500.000 (estorno). Vazio, zero ou inválido →
 * null. A conversão em si é `milhoesParaTokens`; aqui só o sinal.
 */
export function quantidadeEmTokens(texto: string): number | null {
  const limpo = texto.trim();
  const negativo = limpo.startsWith("-");
  const tokens = milhoesParaTokens(negativo ? limpo.slice(1) : limpo);
  return tokens === null ? null : negativo ? -tokens : tokens;
}

/**
 * Crédito manual de tokens de IA numa empresa (aba Clientes de /admin/cobranca).
 * Quantidade em milhões, negativa para estorno, motivo obrigatório. Quem recusa
 * de verdade é a rota; o formulário só evita a ida e volta.
 */
export function CreditarTokens({ tenantId, empresa, saldo }: { tenantId: string; empresa: string; saldo: string }) {
  const t = useT();
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [quantidade, setQuantidade] = useState("");
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const tokens = quantidadeEmTokens(quantidade);
    if (tokens === null || motivo.trim() === "") {
      toast.error(t("Informe a quantidade em milhões de tokens (ex.: 2,5 ou -1) e o motivo."));
      return;
    }
    setSalvando(true);
    try {
      await apiClient.post(`/api/v1/admin/tenants/${tenantId}/tokens`, { quantidade: tokens, motivo: motivo.trim() });
      toast.success(t("Tokens creditados."));
      setAberto(false);
      setQuantidade("");
      setMotivo("");
      router.refresh();
    } catch (err) {
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={aberto} onOpenChange={setAberto}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">{t("Creditar tokens")}</Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={enviar} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{t("Creditar tokens")} — {empresa}</DialogTitle>
            <DialogDescription>
              {t("Tokens extras acumulam e não vencem. Saldo atual de extras")}: {saldo}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor={`creditar-qtd-${tenantId}`}>{t("Quantidade (em milhões de tokens)")}</Label>
            <Input
              id={`creditar-qtd-${tenantId}`}
              inputMode="decimal"
              value={quantidade}
              onChange={(e) => setQuantidade(e.target.value)}
              aria-describedby={`creditar-dica-${tenantId}`}
            />
            <p id={`creditar-dica-${tenantId}`} className="text-xs text-muted-foreground">
              {t("Use um número negativo para estornar. Exemplo: 2,5 credita 2,5 milhões.")}
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`creditar-motivo-${tenantId}`}>{t("Motivo")}</Label>
            <Textarea id={`creditar-motivo-${tenantId}`} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={salvando}>{t("Creditar")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
