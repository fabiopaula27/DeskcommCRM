"use client";

/**
 * "🎤 Ditar" dentro de um formulário: grava, manda para a IA e devolve os
 * campos preenchidos ao formulário. Mostra o que foi ouvido, para a pessoa
 * conferir antes de salvar. Nada é salvo aqui.
 */
import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { mensagemDeErroDaIa, MENSAGEM_TOKENS_ESGOTADOS_TELA } from "@/lib/cobranca/tokens-esgotados-tela";
import type { RascunhoDeAgendamento, RascunhoDeTarefa, TipoDeRascunho } from "@/lib/contatos/rascunho-por-audio";

import { Gravador } from "./Gravador";

type Resposta<T> = { transcricao: string; campos: T; iaPreencheu: boolean; motivo?: string };

export async function pedirRascunho<T>(contactId: string, tipo: TipoDeRascunho, audio: Blob): Promise<Resposta<T>> {
  const form = new FormData();
  form.append("audio", audio, "ditado");
  form.append("tipo", tipo);
  const res = await fetch(`/api/v1/contacts/${contactId}/rascunho-por-audio`, { method: "POST", body: form });
  const json = (await res.json().catch(() => null)) as { data?: Resposta<T>; error?: { code?: string; message?: string } } | null;
  if (!res.ok || !json?.data)
    throw new Error(mensagemDeErroDaIa(json?.error?.code, json?.error?.message ?? "Não consegui processar o áudio.", (x) => x));
  return json.data;
}

export function DitarPorAudio<T extends TipoDeRascunho>({
  contactId,
  tipo,
  onRascunho,
}: {
  contactId: string;
  tipo: T;
  onRascunho: (campos: T extends "tarefa" ? RascunhoDeTarefa : RascunhoDeAgendamento) => void;
}) {
  const t = useT();
  const [estado, setEstado] = useState<"parado" | "ouvindo" | "pronto" | "erro">("parado");
  const [mensagem, setMensagem] = useState<string | null>(null);

  async function aoGravar(audio: Blob) {
    setEstado("ouvindo");
    setMensagem(null);
    try {
      const r = await pedirRascunho<T extends "tarefa" ? RascunhoDeTarefa : RascunhoDeAgendamento>(contactId, tipo, audio);
      onRascunho(r.campos);
      setEstado("pronto");
      setMensagem(
        r.iaPreencheu
          ? `${t("Ouvi")}: “${r.transcricao}”. ${t("Confira os campos antes de salvar.")}`
          : r.motivo === "tokens_esgotados"
            ? `${t("Ouvi")}: “${r.transcricao}”. ${t(MENSAGEM_TOKENS_ESGOTADOS_TELA)}`
            : `${t("Ouvi")}: “${r.transcricao}”. ${t("A IA não preencheu os campos; complete à mão.")}`,
      );
    } catch (e) {
      setEstado("erro");
      setMensagem(e instanceof Error ? t(e.message) : t("Não consegui processar o áudio."));
    }
  }

  return (
    <div className="space-y-1.5 rounded-md border border-dashed border-border p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Gravador
          aoGravar={aoGravar}
          desativado={estado === "ouvindo"}
          rotulo={tipo === "tarefa" ? t("Ditar tarefa") : t("Ditar agendamento")}
        />
        {estado === "ouvindo" && <span className="text-xs text-text-muted">{t("Ouvindo e preenchendo…")}</span>}
      </div>
      {mensagem && (
        <p
          role={estado === "erro" ? "alert" : "status"}
          className={estado === "erro" ? "text-xs text-destructive" : "text-xs text-text-muted"}
          data-testid="resultado-do-ditado"
        >
          {mensagem}
        </p>
      )}
    </div>
  );
}
