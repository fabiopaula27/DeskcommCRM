"use client";

/**
 * Botão "Resumo da conversa" do Inbox: popup com data inicial/final e um
 * prompt opcional; a IA resume só as mensagens do período. O resultado pode
 * ser copiado ou salvo como anotação do contato. Nada vai para o cliente.
 */
import { mensagemDeErroDaIa } from "@/lib/cobranca/tokens-esgotados-tela";
import { useState } from "react";
import { toast } from "sonner";

import { TextoComNegrito } from "@/components/contacts/TextoComNegrito";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import { Sparkle } from "@/lib/ui/icons";

function hojeLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Limites do período no fuso do navegador: início do dia inicial e fim do final. */
export function limitesDoPeriodo(de: string, ate: string): { de: string; ate: string } {
  return {
    de: new Date(`${de}T00:00:00`).toISOString(),
    ate: new Date(`${ate}T23:59:59.999`).toISOString(),
  };
}

export function ResumoDaConversa({ conversationId, contactId }: { conversationId: string; contactId: string | null }) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const [de, setDe] = useState(hojeLocal);
  const [ate, setAte] = useState(hojeLocal);
  const [prompt, setPrompt] = useState("");
  const [gerando, setGerando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [resumo, setResumo] = useState<{ texto: string; semMensagens: boolean } | null>(null);

  async function gerar() {
    if (!de || !ate) return;
    if (de > ate) {
      toast.error(t("A data inicial deve ser antes da final."));
      return;
    }
    setGerando(true);
    setResumo(null);
    try {
      const res = await fetch(`/api/v1/conversations/${conversationId}/resumo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...limitesDoPeriodo(de, ate), prompt: prompt.trim() || null }),
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { texto: string; semMensagens: boolean };
        error?: { code?: string; message?: string };
      } | null;
      if (!res.ok || !json?.data)
        throw new Error(mensagemDeErroDaIa(json?.error?.code, json?.error?.message ?? t("Não foi possível gerar o resumo."), t));
      setResumo(json.data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Não foi possível gerar o resumo."));
    } finally {
      setGerando(false);
    }
  }

  async function salvarComoAnotacao() {
    if (!resumo || !contactId) return;
    setSalvando(true);
    try {
      const periodo = de === ate ? de.split("-").reverse().join("/") : `${de.split("-").reverse().join("/")} – ${ate.split("-").reverse().join("/")}`;
      const res = await fetch(`/api/v1/contacts/${contactId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: `${t("Resumo da conversa")} (${periodo})\n\n${resumo.texto}` }),
      });
      if (!res.ok) throw new Error();
      toast.success(t("Resumo salvo nas anotações do contato."));
    } catch {
      toast.error(t("Não consegui salvar a anotação."));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setAberto(true)} data-testid="resumo-da-conversa">
        <Sparkle size={14} className="mr-1" aria-hidden /> {t("Resumo da conversa")}
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Resumo da conversa")}</DialogTitle>
            <DialogDescription>
              {t("Escolha o período e, se quiser, diga o que a IA deve focar. Sem prompt, ela faz um resumo geral.")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-sm font-medium">
              <span>{t("Data inicial")}</span>
              <input
                type="date"
                value={de}
                max={ate || undefined}
                onChange={(e) => setDe(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
              />
            </label>
            <label className="space-y-1 text-sm font-medium">
              <span>{t("Data final")}</span>
              <input
                type="date"
                value={ate}
                min={de || undefined}
                onChange={(e) => setAte(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
              />
            </label>
          </div>
          <label className="block space-y-1 text-sm font-medium">
            <span>{t("Prompt (opcional)")}</span>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder={t("Ex.: liste as objeções do cliente e o que foi prometido.")}
              className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm font-normal"
            />
          </label>
          <div>
            <Button onClick={() => void gerar()} disabled={gerando || !de || !ate}>
              {gerando ? t("Gerando…") : t("Gerar resumo")}
            </Button>
          </div>
          {resumo && (
            <div className="space-y-2">
              <div className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 text-sm" data-testid="texto-do-resumo">
                <TextoComNegrito texto={resumo.texto} />
              </div>
              {!resumo.semMensagens && (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard?.writeText(resumo.texto).then(
                        () => toast.success(t("Copiado.")),
                        () => toast.error(t("Não consegui copiar.")),
                      );
                    }}
                  >
                    {t("Copiar")}
                  </Button>
                  {contactId && (
                    <Button size="sm" variant="outline" disabled={salvando} onClick={() => void salvarComoAnotacao()}>
                      {salvando ? t("Salvando…") : t("Salvar como anotação")}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
