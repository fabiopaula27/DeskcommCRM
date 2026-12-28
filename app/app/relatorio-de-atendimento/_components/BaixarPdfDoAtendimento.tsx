"use client";

/**
 * "Baixar PDF" do Relatório de atendimento: janela com a escolha das abas e
 * download pelo servidor. Usa os filtros APLICADOS, não os campos em edição.
 */
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import {
  ABAS_DO_PDF_ATENDIMENTO,
  ROTULO_DA_ABA_ATENDIMENTO,
  type AbaDoPdfAtendimento,
} from "@/lib/relatorio-atendimento/abas-do-pdf";

import type { FiltrosAtendimento } from "./tipos";
import { queryDosFiltros } from "./useAtendimentoV2";

/** `null` = "Todas as abas" (inclusive as que vierem depois); marcada, trava as outras. */
function EscolhaDeAbasDoAtendimento(p: {
  valor: AbaDoPdfAtendimento[] | null;
  onChange: (v: AbaDoPdfAtendimento[] | null) => void;
}) {
  const t = useT();
  const todas = p.valor === null;
  const marcadas = new Set(p.valor ?? ABAS_DO_PDF_ATENDIMENTO);

  function alternar(aba: AbaDoPdfAtendimento, ligada: boolean) {
    const proximas = new Set(p.valor ?? []);
    if (ligada) proximas.add(aba);
    else proximas.delete(aba);
    p.onChange(ABAS_DO_PDF_ATENDIMENTO.filter((a) => proximas.has(a)));
  }

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">{t("Abas do PDF")}</legend>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={todas} onChange={(e) => p.onChange(e.target.checked ? null : [])} />
        {t("Todas as abas")}
      </label>
      <div className="grid gap-2 pl-6 sm:grid-cols-2">
        {ABAS_DO_PDF_ATENDIMENTO.map((aba) => (
          <label key={aba} className={`flex items-center gap-2 text-sm ${todas ? "opacity-60" : ""}`}>
            <input
              type="checkbox"
              disabled={todas}
              checked={marcadas.has(aba)}
              onChange={(e) => alternar(aba, e.target.checked)}
            />
            {t(ROTULO_DA_ABA_ATENDIMENTO[aba])}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Nome do arquivo vindo do `content-disposition`; sem ele, um nome genérico. */
function nomeDoArquivo(disposicao: string | null): string {
  const m = disposicao?.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
  const bruto = m?.[1] ?? m?.[2];
  if (!bruto) return "Relatorio-de-atendimento.pdf";
  try {
    return decodeURIComponent(bruto);
  } catch {
    return bruto;
  }
}

async function mensagemDeErro(r: Response, padrao: string): Promise<string> {
  try {
    const corpo = (await r.json()) as { error?: { message?: string } };
    return corpo.error?.message || padrao;
  } catch {
    return padrao;
  }
}

export function BaixarPdfDoAtendimento({ filtros, desabilitado = false }: { filtros: FiltrosAtendimento; desabilitado?: boolean }) {
  const t = useT();
  const [aberta, setAberta] = useState(false);
  const [abas, setAbas] = useState<AbaDoPdfAtendimento[] | null>(null);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const podeGerar = !gerando && (abas === null || abas.length > 0);

  async function gerar() {
    if (!podeGerar) return;
    const q = new URLSearchParams(queryDosFiltros(filtros));
    q.set("abas", abas === null ? "todas" : abas.join(","));
    const padrao = t("Não consegui gerar o PDF agora.");
    setErro(null);
    setGerando(true);
    try {
      const r = await fetch(`/api/v1/reports/atendimento-v2/pdf?${q.toString()}`, { credentials: "same-origin" });
      if (!r.ok) {
        setErro(await mensagemDeErro(r, padrao));
        return;
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = nomeDoArquivo(r.headers.get("content-disposition"));
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setAberta(false);
    } catch {
      setErro(padrao);
    } finally {
      setGerando(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={desabilitado}
        onClick={() => {
          setErro(null);
          setAberta(true);
        }}
      >
        {t("Baixar PDF")}
      </Button>
      <Dialog open={aberta} onOpenChange={(v) => !gerando && setAberta(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Baixar PDF")}</DialogTitle>
            <DialogDescription>{t("Escolha as abas que entram no PDF.")}</DialogDescription>
          </DialogHeader>
          <EscolhaDeAbasDoAtendimento valor={abas} onChange={setAbas} />
          {erro ? (
            <p role="alert" className="text-sm text-error-fg">
              {erro}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={gerando} onClick={() => setAberta(false)}>
              {t("Cancelar")}
            </Button>
            <Button type="button" disabled={!podeGerar} onClick={() => void gerar()}>
              {gerando ? t("Gerando…") : t("Gerar PDF")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
