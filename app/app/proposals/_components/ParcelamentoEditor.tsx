"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { diaDeHojeLocal } from "@/lib/ai/pacing-knobs";
import { formatCents } from "@/lib/money";
import {
  FORMAS_DE_PAGAMENTO,
  MAX_PARCELAS,
  gerarParcelas,
  somaDasParcelas,
  type FormaDePagamento,
  type Parcela,
} from "@/lib/propostas/estrutura";

export interface ParcelamentoEditorProps {
  totalCents: number;
  parcelas: Parcela[];
  onChange(p: Parcela[]): void;
  desabilitado?: boolean;
  /** Desliga o aviso de soma diferente do total (padrão: liga). */
  avisarDiferenca?: boolean;
  moeda?: string;
}

const CLASSE_CAMPO = "w-full rounded-md border px-2 py-1 text-sm disabled:bg-muted";

/**
 * Parcelamento estruturado: gera N parcelas a partir do total (o resto vai na
 * 1ª — regra em `gerarParcelas`) e deixa cada linha editável. A soma diferente
 * do total AVISA, nunca bloqueia: há negociação legítima com entrada à parte.
 */
export function ParcelamentoEditor({
  totalCents,
  parcelas,
  onChange,
  desabilitado = false,
  avisarDiferenca = true,
  moeda = "BRL",
}: ParcelamentoEditorProps) {
  const t = useT();
  const [ligado, setLigado] = useState(parcelas.length > 0);
  const [quantidade, setQuantidade] = useState(String(parcelas.length > 0 ? parcelas.length : 1));
  const [primeiroVencimento, setPrimeiroVencimento] = useState(() => parcelas[0]?.vencimento ?? diaDeHojeLocal());
  const [forma, setForma] = useState<FormaDePagamento>(parcelas[0]?.forma ?? "pix");
  const [observacao, setObservacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);

  const soma = somaDasParcelas(parcelas);
  const semTotal = totalCents <= 0;

  function alternar(v: boolean) {
    setLigado(v);
    setErro(null);
    if (!v) onChange([]);
  }

  function gerar() {
    setErro(null);
    try {
      onChange(
        gerarParcelas({
          totalCents,
          quantidade: Number(quantidade),
          primeiroVencimento,
          forma,
          observacao: observacao.trim() || null,
        }),
      );
    } catch {
      setErro(
        t("Informe de 1 a {max} parcelas e uma data de vencimento válida.").replace("{max}", String(MAX_PARCELAS)),
      );
    }
  }

  function atualizar(idx: number, patch: Partial<Parcela>) {
    onChange(parcelas.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  }

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <Switch
          id="parcelar"
          checked={ligado}
          onCheckedChange={alternar}
          disabled={desabilitado}
          aria-label={t("Parcelar")}
        />
        <Label htmlFor="parcelar">{t("Parcelar")}</Label>
      </div>

      {ligado && (
        <>
          <div className="grid gap-2 sm:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="parcelas-quantidade">{t("Quantidade de parcelas")}</Label>
              <Input
                id="parcelas-quantidade"
                type="number"
                min={1}
                max={MAX_PARCELAS}
                value={quantidade}
                disabled={desabilitado}
                onChange={(e) => setQuantidade(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="parcelas-primeiro-vencimento">{t("1º vencimento")}</Label>
              <Input
                id="parcelas-primeiro-vencimento"
                type="date"
                value={primeiroVencimento}
                disabled={desabilitado}
                onChange={(e) => setPrimeiroVencimento(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="parcelas-forma">{t("Forma de pagamento")}</Label>
              <select
                id="parcelas-forma"
                className={CLASSE_CAMPO}
                value={forma}
                disabled={desabilitado}
                onChange={(e) => setForma(e.target.value as FormaDePagamento)}
              >
                {FORMAS_DE_PAGAMENTO.map((f) => (
                  <option key={f.valor} value={f.valor}>
                    {t(f.rotulo)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="parcelas-observacao">{t("Observação")}</Label>
              <Input
                id="parcelas-observacao"
                maxLength={500}
                value={observacao}
                disabled={desabilitado}
                onChange={(e) => setObservacao(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" size="sm" disabled={desabilitado || semTotal} onClick={gerar}>
              {t("Gerar parcelas")}
            </Button>
            {semTotal && (
              <p className="text-sm text-muted-foreground">{t("Adicione produtos para parcelar.")}</p>
            )}
          </div>
          {erro && (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          )}

          {parcelas.length > 0 && (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted">
                  <tr>
                    <th scope="col" className="p-2 text-left">#</th>
                    <th scope="col" className="p-2 text-left">{t("Vencimento")}</th>
                    <th scope="col" className="p-2 text-right">{t("Valor (R$)")}</th>
                    <th scope="col" className="p-2 text-left">{t("Forma")}</th>
                    <th scope="col" className="p-2 text-left">{t("Observação")}</th>
                    <th scope="col" className="p-2">
                      <span className="sr-only">{t("Remover")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {parcelas.map((p, idx) => (
                    <tr key={idx} data-testid="linha-parcela">
                      <td className="p-2 tabular-nums">{idx + 1}</td>
                      <td className="p-2">
                        <input
                          type="date"
                          aria-label={t("Vencimento da parcela {n}").replace("{n}", String(idx + 1))}
                          className={CLASSE_CAMPO}
                          value={p.vencimento}
                          disabled={desabilitado}
                          onChange={(e) => e.target.value && atualizar(idx, { vencimento: e.target.value })}
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          aria-label={t("Valor da parcela {n}").replace("{n}", String(idx + 1))}
                          className={`${CLASSE_CAMPO} text-right`}
                          value={p.valor_cents / 100}
                          disabled={desabilitado}
                          onChange={(e) =>
                            atualizar(idx, { valor_cents: Math.max(0, Math.round(Number(e.target.value) * 100) || 0) })
                          }
                        />
                      </td>
                      <td className="p-2">
                        <select
                          aria-label={t("Forma da parcela {n}").replace("{n}", String(idx + 1))}
                          className={CLASSE_CAMPO}
                          value={p.forma}
                          disabled={desabilitado}
                          onChange={(e) => atualizar(idx, { forma: e.target.value as FormaDePagamento })}
                        >
                          {FORMAS_DE_PAGAMENTO.map((f) => (
                            <option key={f.valor} value={f.valor}>
                              {t(f.rotulo)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <input
                          aria-label={t("Observação da parcela {n}").replace("{n}", String(idx + 1))}
                          className={CLASSE_CAMPO}
                          maxLength={500}
                          value={p.observacao ?? ""}
                          disabled={desabilitado}
                          onChange={(e) => atualizar(idx, { observacao: e.target.value || null })}
                        />
                      </td>
                      <td className="p-2 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={desabilitado}
                          onClick={() => onChange(parcelas.filter((_, i) => i !== idx))}
                        >
                          {t("Remover")}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-sm font-medium tabular-nums">
            {t("Soma das parcelas: {valor}").replace("{valor}", formatCents(soma, moeda))}
          </p>
          {avisarDiferenca && parcelas.length > 0 && soma !== totalCents && (
            <p role="status" className="rounded-md border border-warning/40 bg-warning-bg p-2 text-sm text-warning-fg">
              {t("A soma das parcelas ({soma}) não bate com o total dos produtos ({total}).")
                .replace("{soma}", formatCents(soma, moeda))
                .replace("{total}", formatCents(totalCents, moeda))}
            </p>
          )}
        </>
      )}
    </div>
  );
}
