"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { AvaliacaoDoAtendimento } from "@/lib/avaliacao-atendimento/consulta";
import { rotuloDoCriterio } from "@/app/app/ai/system-agents/_components/ConfigDeAvaliacao";

import { classesDaNota, falhasDe, formatarNota, notasPorCriterio, rotuloDaClassificacao } from "./apresentacao";
import { DetalheDaAvaliacao } from "./DetalheDaAvaliacao";

type Props = { conversationId?: string | null; leadId?: string | null };

/**
 * Última avaliação do atendimento, na conversa (por `conversation_id`) ou no
 * lead (por `lead_id`). Sem avaliação — ou se a leitura falhar — não renderiza
 * nada: o cartão é um extra, nunca um bloqueio da tela onde mora.
 */
export function CartaoDaAvaliacao({ conversationId, leadId }: Props) {
  const t = useT();
  const [avaliacao, setAvaliacao] = useState<AvaliacaoDoAtendimento | null>(null);
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    setAvaliacao(null);
    const filtro = conversationId
      ? `conversation_id=${encodeURIComponent(conversationId)}`
      : leadId
        ? `lead_id=${encodeURIComponent(leadId)}`
        : null;
    if (!filtro) return;
    let cancelado = false;
    apiClient
      .get<{ data: AvaliacaoDoAtendimento[] }>(`/api/v1/service-evaluations?${filtro}&limit=1`)
      .then((r) => {
        if (!cancelado) setAvaliacao(r.data?.[0] ?? null);
      })
      .catch(() => {
        if (!cancelado) setAvaliacao(null);
      });
    return () => {
      cancelado = true;
    };
  }, [conversationId, leadId]);

  if (!avaliacao) return null;

  const cor = classesDaNota(avaliacao.nota_geral);
  const falhas = falhasDe(avaliacao.falhas);

  return (
    <section data-testid="cartao-da-avaliacao" className="space-y-3 rounded-md border p-3">
      <h3 className="text-sm font-medium">{t("Avaliação do atendimento")}</h3>
      <div className="flex items-baseline gap-3">
        <span className={`text-4xl font-semibold ${cor.texto}`}>{formatarNota(avaliacao.nota_geral)}</span>
        <span className={`text-sm font-medium ${cor.texto}`}>{rotuloDaClassificacao(avaliacao.classificacao, t)}</span>
      </div>
      <ul className="space-y-1.5">
        {notasPorCriterio(avaliacao.notas.por_perfil).map(([chave, nota]) => (
          <li key={chave} className="text-xs">
            <div className="flex justify-between">
              <span>{rotuloDoCriterio(chave, t)}</span>
              <span className="tabular-nums">{nota}/10</span>
            </div>
            <div className="h-1.5 rounded-full bg-muted">
              <div
                className={`h-1.5 rounded-full ${classesDaNota(nota * 10).barra}`}
                style={{ width: `${Math.max(0, Math.min(10, nota)) * 10}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      {falhas.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-xs font-medium">{t("Falhas")}</h4>
          <ul className="list-disc space-y-0.5 pl-4 text-xs">
            {falhas.map((f, i) => (
              <li key={i}>{f.descricao}</li>
            ))}
          </ul>
        </div>
      )}
      <Button type="button" variant="outline" size="sm" onClick={() => setAberto(true)}>
        {t("Ver detalhes")}
      </Button>
      <DetalheDaAvaliacao avaliacao={avaliacao} open={aberto} onOpenChange={setAberto} />
    </section>
  );
}
