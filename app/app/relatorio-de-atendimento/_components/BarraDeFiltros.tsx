"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";

import { rotuloDoCanal } from "./nomes";
import { CANAIS, type Canal, type Opcao } from "./tipos";

export type Preset = "hoje" | "ontem" | "7d" | "30d" | "mes" | "personalizado";

/** Estado dos campos (dias no fuso da organização), antes de virar instantes. */
export type CamposDoFiltro = {
  preset: Preset;
  de: string;
  ate: string;
  canal: Canal | "";
  user_id: string;
  setor_id: string;
};

const SELECT = "h-9 rounded-md border border-border bg-surface px-2 text-sm";

function rotuloDoPreset(p: Preset, t: (s: string) => string): string {
  switch (p) {
    case "hoje":
      return t("Hoje");
    case "ontem":
      return t("Ontem");
    case "7d":
      return t("7 dias");
    case "30d":
      return t("30 dias");
    case "mes":
      return t("Este mês");
    case "personalizado":
      return t("Personalizado");
  }
}

const PRESETS: Preset[] = ["hoje", "ontem", "7d", "30d", "mes", "personalizado"];

export function BarraDeFiltros({
  campos,
  onChange,
  onPreset,
  onAplicar,
  atendentes,
  filas,
}: {
  campos: CamposDoFiltro;
  onChange: (c: CamposDoFiltro) => void;
  onPreset: (p: Preset) => void;
  onAplicar: () => void;
  atendentes: Opcao[];
  filas: Opcao[];
}) {
  const t = useT();
  const invalido = !campos.de || !campos.ate || campos.de > campos.ate;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalido) onAplicar();
      }}
    >
      <div role="group" aria-label={t("Período")} className="flex flex-wrap gap-1 rounded-md border border-border bg-bg p-1">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={campos.preset === p}
            onClick={() => onPreset(p)}
            className={`rounded px-3 py-1.5 text-sm ${
              campos.preset === p ? "bg-accent font-semibold text-white shadow-sm" : "text-text-muted hover:text-text"
            }`}
          >
            {rotuloDoPreset(p, t)}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {campos.preset === "personalizado" ? (
          <>
            <label className="flex flex-col gap-1 text-xs text-text-muted">
              {t("De")}
              <Input type="date" value={campos.de} max={campos.ate} onChange={(e) => onChange({ ...campos, de: e.target.value })} className="w-40" />
            </label>
            <label className="flex flex-col gap-1 text-xs text-text-muted">
              {t("Até")}
              <Input type="date" value={campos.ate} min={campos.de} onChange={(e) => onChange({ ...campos, ate: e.target.value })} className="w-40" />
            </label>
          </>
        ) : null}
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Canal")}
          <select aria-label={t("Canal")} className={SELECT} value={campos.canal} onChange={(e) => onChange({ ...campos, canal: e.target.value as Canal | "" })}>
            <option value="">{t("Todos os canais")}</option>
            {CANAIS.map((c) => (
              <option key={c} value={c}>
                {rotuloDoCanal(c, t)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Atendente")}
          <select aria-label={t("Atendente")} className={SELECT} value={campos.user_id} onChange={(e) => onChange({ ...campos, user_id: e.target.value })}>
            <option value="">{t("Todos os atendentes")}</option>
            {atendentes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nome}
              </option>
            ))}
          </select>
        </label>
        {filas.length > 0 ? (
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Fila")}
            <select aria-label={t("Fila")} className={SELECT} value={campos.setor_id} onChange={(e) => onChange({ ...campos, setor_id: e.target.value })}>
              <option value="">{t("Todas as filas")}</option>
              {filas.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nome}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button type="submit" disabled={invalido}>
          {t("Aplicar")}
        </Button>
      </div>
    </form>
  );
}
