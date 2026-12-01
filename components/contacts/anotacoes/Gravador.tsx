"use client";

/**
 * Gravador de áudio do navegador (anotações, tarefa ditada, agendamento ditado).
 * Escolhe o formato que o navegador grava (webm; mp4 no Safari/iPhone), limite
 * de 10 min, e desliga o microfone se a tela some no meio da gravação.
 */
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { mimeDeGravacao } from "@/lib/contatos/linha-do-tempo-das-anotacoes";
import { Microphone, X } from "@/lib/ui/icons";

const LIMITE_DA_GRAVACAO_S = 600;

export function Gravador({
  aoGravar,
  desativado,
  rotulo,
}: {
  aoGravar: (b: Blob, duracao: number) => void;
  desativado: boolean;
  /** Já traduzido por quem chama; ausente = "Gravar áudio". */
  rotulo?: string;
}) {
  const t = useT();
  const [gravando, setGravando] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const rec = useRef<{ r: MediaRecorder; partes: Blob[]; inicio: number; timer: number; descartar: boolean } | null>(null);

  // Saiu da aba gravando: desliga o microfone e descarta — nada é enviado.
  useEffect(
    () => () => {
      const atual = rec.current;
      if (atual && atual.r.state !== "inactive") {
        atual.descartar = true;
        atual.r.stop();
      }
    },
    [],
  );

  async function comecar() {
    setErro(null);
    const mime =
      typeof MediaRecorder !== "undefined" ? mimeDeGravacao((m) => MediaRecorder.isTypeSupported(m)) : null;
    if (!mime || !navigator.mediaDevices?.getUserMedia) {
      setErro(t("Este navegador não grava áudio. Envie um arquivo de áudio."));
      return;
    }
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream, { mimeType: mime });
      const ativo = stream;
      const estado = { r, partes: [] as Blob[], inicio: Date.now(), timer: 0, descartar: false };
      r.ondataavailable = (e) => e.data.size > 0 && estado.partes.push(e.data);
      r.onstop = () => {
        ativo.getTracks().forEach((tr) => tr.stop());
        window.clearInterval(estado.timer);
        setGravando(false);
        if (!estado.descartar && estado.partes.length) {
          aoGravar(new Blob(estado.partes, { type: mime.split(";")[0] }), Math.round((Date.now() - estado.inicio) / 1000));
        }
      };
      estado.timer = window.setInterval(() => {
        const s = Math.round((Date.now() - estado.inicio) / 1000);
        setSegundos(s);
        if (s >= LIMITE_DA_GRAVACAO_S) r.stop();
      }, 500);
      rec.current = estado;
      setSegundos(0);
      setGravando(true);
      r.start();
    } catch {
      stream?.getTracks().forEach((tr) => tr.stop());
      setErro(t("Não consegui usar o microfone. Libere o acesso no navegador."));
    }
  }

  function parar(descartar: boolean) {
    if (!rec.current) return;
    rec.current.descartar = descartar;
    rec.current.r.stop();
  }

  if (gravando) {
    const mm = String(Math.floor(segundos / 60)).padStart(1, "0");
    const ss = String(segundos % 60).padStart(2, "0");
    return (
      <span className="flex items-center gap-2" role="status">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" aria-hidden />
        <span className="text-sm tabular-nums">{t("Gravando")} {mm}:{ss}</span>
        <Button size="sm" onClick={() => parar(false)}>{t("Parar e salvar")}</Button>
        <Button size="sm" variant="ghost" onClick={() => parar(true)} aria-label={t("Descartar gravação")}>
          <X className="h-4 w-4" aria-hidden />
        </Button>
      </span>
    );
  }
  return (
    <>
      <Button variant="outline" size="sm" disabled={desativado} onClick={comecar}>
        <Microphone className="mr-1.5 h-4 w-4" aria-hidden /> {rotulo ?? t("Gravar áudio")}
      </Button>
      {erro && <span className="text-xs text-destructive">{erro}</span>}
    </>
  );
}
