"use client";

/**
 * Quais abas entram no PDF. `null` quer dizer "Todas as abas" (inclusive as que
 * vierem depois); marcada, ela trava as caixas individuais.
 */
import { useT } from "@/hooks/i18n/useT";
import { ABAS_DO_PDF, ROTULO_DA_ABA, type AbaDoPdf } from "@/lib/relatorios/abas";

export function EscolhaDeAbas(p: { valor: AbaDoPdf[] | null; onChange: (v: AbaDoPdf[] | null) => void }) {
  const t = useT();
  const todas = p.valor === null;
  const marcadas = new Set(p.valor ?? ABAS_DO_PDF);

  function alternar(aba: AbaDoPdf, ligada: boolean) {
    const proximas = new Set(p.valor ?? []);
    if (ligada) proximas.add(aba);
    else proximas.delete(aba);
    p.onChange(ABAS_DO_PDF.filter((a) => proximas.has(a)));
  }

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">{t("Abas do PDF")}</legend>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={todas} onChange={(e) => p.onChange(e.target.checked ? null : [])} />
        {t("Todas as abas")}
      </label>
      <div className="grid gap-2 pl-6 sm:grid-cols-2">
        {ABAS_DO_PDF.map((aba) => (
          <label key={aba} className={`flex items-center gap-2 text-sm ${todas ? "opacity-60" : ""}`}>
            <input
              type="checkbox"
              disabled={todas}
              checked={marcadas.has(aba)}
              onChange={(e) => alternar(aba, e.target.checked)}
            />
            {t(ROTULO_DA_ABA[aba])}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
