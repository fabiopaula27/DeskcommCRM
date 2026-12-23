"use client";
/**
 * Campos da avaliação do agente de atendimento (spec 2026-12-22): perfis,
 * pesos por critério (cada perfil ativo soma 100), quando avaliar e quando
 * avisar a Central. Controlado — quem guarda o estado é o formulário do agente.
 */
import * as React from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import {
  CRITERIOS,
  JANELA_DIAS_MAX,
  JANELA_DIAS_MIN,
  PERFIS,
  type ConfigDeAvaliacao,
  type Perfil,
} from "@/lib/avaliacao-atendimento/config";

type Traduzir = (s: string) => string;

/** Rótulos literais — `t()` com literal, para o guarda de i18n enxergar cada um. */
export function rotuloDoPerfil(perfil: Perfil, t: Traduzir): string {
  return perfil === "atendimento" ? t("Atendimento ao cliente") : t("Comercial e vendas");
}

export function rotuloDoCriterio(chave: string, t: Traduzir): string {
  switch (chave) {
    case "comunicacao":
      return t("Comunicação");
    case "agilidade":
      return t("Agilidade");
    case "entendimento":
      return t("Entendimento");
    case "resolucao":
      return t("Resolução");
    case "empatia":
      return t("Empatia");
    case "proatividade":
      return t("Proatividade");
    case "conhecimento":
      return t("Conhecimento");
    case "organizacao":
      return t("Organização");
    case "conflitos":
      return t("Conflitos");
    case "encerramento":
      return t("Encerramento");
    case "oportunidade":
      return t("Oportunidade");
    case "qualificacao":
      return t("Qualificação");
    case "apresentacao":
      return t("Apresentação");
    case "argumentacao":
      return t("Argumentação");
    case "objecoes":
      return t("Objeções");
    case "negociacao":
      return t("Negociação");
    case "fechamento":
      return t("Fechamento");
    case "follow_up":
      return t("Follow-up");
    default:
      return chave;
  }
}

export function somaDoPerfil(c: ConfigDeAvaliacao, perfil: Perfil): number {
  return CRITERIOS[perfil].reduce((s, d) => s + (c.pesos[perfil][d.chave] ?? 0), 0);
}

const inteiroEntre = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

/** Mesma regra do schema da API: ao menos um perfil, cada perfil ativo soma 100, limites dos números. */
export function configDeAvaliacaoValida(c: ConfigDeAvaliacao): boolean {
  return (
    c.perfis.length >= 1 &&
    c.perfis.every((p) => somaDoPerfil(c, p) === 100) &&
    inteiroEntre(c.avaliar_apos_horas, 1, 72) &&
    inteiroEntre(c.nota_minima_alerta, 0, 100) &&
    inteiroEntre(c.janela_dias, JANELA_DIAS_MIN, JANELA_DIAS_MAX)
  );
}

interface Props {
  value: ConfigDeAvaliacao;
  onChange: (v: ConfigDeAvaliacao) => void;
  disabled: boolean;
}

export function ConfigDeAvaliacaoCampos({ value, onChange, disabled }: Props) {
  const t = useT();

  function alternarPerfil(p: Perfil) {
    const perfis = value.perfis.includes(p) ? value.perfis.filter((x) => x !== p) : [...value.perfis, p];
    onChange({ ...value, perfis: PERFIS.filter((x) => perfis.includes(x)) });
  }

  function mudarPeso(p: Perfil, chave: string, bruto: string) {
    const n = bruto === "" ? 0 : Math.max(0, Math.min(100, Math.trunc(Number(bruto)) || 0));
    onChange({ ...value, pesos: { ...value.pesos, [p]: { ...value.pesos[p], [chave]: n } } });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{t("O que avaliar")}</h3>
        {PERFIS.map((p) => (
          <label key={p} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={value.perfis.includes(p)}
              disabled={disabled}
              onChange={() => alternarPerfil(p)}
            />
            {rotuloDoPerfil(p, t)}
          </label>
        ))}
        {value.perfis.length === 0 ? (
          <p className="text-xs text-destructive">{t("Escolha ao menos um perfil.")}</p>
        ) : null}
      </div>

      {value.perfis.map((p) => {
        const soma = somaDoPerfil(value, p);
        return (
          <div key={p} className="flex flex-col gap-2 rounded-md border border-border p-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-medium">{rotuloDoPerfil(p, t)}</h4>
              <span className={soma === 100 ? "text-sm text-muted-foreground" : "text-sm font-medium text-destructive"}>
                {t("Total:")} {soma}/100
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("Peso 0 desliga o critério. Os pesos do perfil precisam somar 100.")}
            </p>
            {CRITERIOS[p].map((d) => {
              const rotulo = rotuloDoCriterio(d.chave, t);
              return (
                <div key={d.chave} className="flex items-center justify-between gap-3 text-sm">
                  <span>{rotulo}</span>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    className="w-20"
                    aria-label={`${t("Peso de")} ${rotulo}`}
                    value={value.pesos[p][d.chave] ?? 0}
                    disabled={disabled}
                    onChange={(e) => mudarPeso(p, d.chave, e.target.value)}
                  />
                </div>
              );
            })}
          </div>
        );
      })}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Label htmlFor="sa-avaliar-horas">{t("Avaliar depois de")}</Label>
        <Input
          id="sa-avaliar-horas"
          type="number"
          min={1}
          max={72}
          className="w-20"
          value={value.avaliar_apos_horas}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, avaliar_apos_horas: Number(e.target.value) })}
        />
        <span>{t("horas sem mensagem nova")}</span>
      </div>
      {!inteiroEntre(value.avaliar_apos_horas, 1, 72) ? (
        <p className="text-xs text-destructive">{t("Use um número entre 1 e 72.")}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Label htmlFor="sa-janela-dias">{t("Avaliar conversas dos últimos")}</Label>
        <Input
          id="sa-janela-dias"
          type="number"
          min={JANELA_DIAS_MIN}
          max={JANELA_DIAS_MAX}
          className="w-20"
          value={value.janela_dias}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, janela_dias: Number(e.target.value) })}
        />
        <span>{t("dias")}</span>
      </div>
      {!inteiroEntre(value.janela_dias, JANELA_DIAS_MIN, JANELA_DIAS_MAX) ? (
        <p className="text-xs text-destructive">{t("Use um número entre 7 e 90.")}</p>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Switch
            id="sa-alerta-central"
            checked={value.alerta_central}
            disabled={disabled}
            onCheckedChange={(v) => onChange({ ...value, alerta_central: v })}
          />
          <Label htmlFor="sa-alerta-central">{t("Avisar na Central quando houver falha grave ou nota baixa")}</Label>
        </div>
        {value.alerta_central ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Label htmlFor="sa-nota-minima">{t("Nota abaixo de")}</Label>
            <Input
              id="sa-nota-minima"
              type="number"
              min={0}
              max={100}
              className="w-20"
              value={value.nota_minima_alerta}
              disabled={disabled}
              onChange={(e) => onChange({ ...value, nota_minima_alerta: Number(e.target.value) })}
            />
          </div>
        ) : null}
        {!inteiroEntre(value.nota_minima_alerta, 0, 100) ? (
          <p className="text-xs text-destructive">{t("Use um número entre 0 e 100.")}</p>
        ) : null}
      </div>
    </div>
  );
}
