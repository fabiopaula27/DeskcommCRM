"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import type { AvaliacaoDoAtendimento } from "@/lib/avaliacao-atendimento/consulta";
import { rotuloDoCriterio } from "@/app/app/ai/system-agents/_components/ConfigDeAvaliacao";

import {
  classesDaNota,
  evidenciasDe,
  formatarDuracao,
  formatarNota,
  rotuloDaClassificacao,
  textosDe,
  type Traduzir,
} from "./apresentacao";

type Props = {
  avaliacao: AvaliacaoDoAtendimento;
  open: boolean;
  onOpenChange: (aberto: boolean) => void;
};

function rotuloDaNatureza(natureza: string, t: Traduzir): string | null {
  if (natureza === "positiva") return t("Positiva");
  if (natureza === "negativa") return t("Negativa");
  return null;
}

/** Na inbox a mensagem existe na tela e a evidência rola até ela; no lead não existe e o clique não faz nada. */
function rolarAteAMensagem(id: string): boolean {
  if (!id) return false;
  const alvo = document.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
  if (!alvo) return false;
  alvo.scrollIntoView({ behavior: "smooth", block: "center" });
  return true;
}

function Lista({ titulo, itens }: { titulo: string; itens: string[] }) {
  if (itens.length === 0) return null;
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-medium">{titulo}</h4>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">
        {itens.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
    </div>
  );
}

export function DetalheDaAvaliacao({ avaliacao, open, onOpenChange }: Props) {
  const t = useT();
  const tempos = avaliacao.tempos;
  const evidencias = evidenciasDe(avaliacao.evidencias);
  const cor = classesDaNota(avaliacao.nota_geral);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Avaliação do atendimento")}</DialogTitle>
          <DialogDescription>
            <span className={cor.texto}>
              {formatarNota(avaliacao.nota_geral)} · {rotuloDaClassificacao(avaliacao.classificacao, t)}
            </span>
            {avaliacao.confianca !== null && (
              <span>
                {" · "}
                {t("Confiança")} <span>{`${Math.round(avaliacao.confianca * 100)}%`}</span>
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1">
            <h4 className="text-sm font-medium">{t("Tempos")}</h4>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">{t("Primeira resposta")}</dt>
              <dd>{formatarDuracao(tempos.primeira_resposta_s, t)}</dd>
              <dt className="text-muted-foreground">{t("Tempo médio de resposta")}</dt>
              <dd>{formatarDuracao(tempos.media_resposta_s, t)}</dd>
              <dt className="text-muted-foreground">{t("Maior espera")}</dt>
              <dd>{formatarDuracao(tempos.maior_espera_s, t)}</dd>
              <dt className="text-muted-foreground">{t("Mensagens do cliente")}</dt>
              <dd>{tempos.mensagens_cliente ?? "—"}</dd>
              <dt className="text-muted-foreground">{t("Mensagens da equipe")}</dt>
              <dd>{tempos.mensagens_equipe ?? "—"}</dd>
            </dl>
          </div>

          <Lista titulo={t("Pontos positivos")} itens={textosDe(avaliacao.pontos_positivos)} />
          <Lista titulo={t("Pontos a melhorar")} itens={textosDe(avaliacao.pontos_negativos)} />
          <Lista titulo={t("Recomendações")} itens={textosDe(avaliacao.recomendacoes)} />

          {evidencias.length > 0 && (
            <div className="space-y-1">
              <h4 className="text-sm font-medium">{t("Evidências")}</h4>
              <ul className="space-y-2">
                {evidencias.map((e, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      className="w-full rounded-md border p-2 text-left text-sm hover:bg-muted"
                      onClick={() => {
                        if (rolarAteAMensagem(e.mensagem_id)) onOpenChange(false);
                      }}
                    >
                      <span className="block">{e.trecho}</span>
                      <span className="text-xs text-muted-foreground">
                        {[e.criterio ? rotuloDoCriterio(e.criterio, t) : null, rotuloDaNatureza(e.natureza, t)]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
