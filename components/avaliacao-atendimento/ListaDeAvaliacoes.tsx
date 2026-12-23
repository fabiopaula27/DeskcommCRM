"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { AvaliacaoDoAtendimento } from "@/lib/avaliacao-atendimento/consulta";

import { classesDaNota, formatarNota, rotuloDaClassificacao } from "./apresentacao";
import { DetalheDaAvaliacao } from "./DetalheDaAvaliacao";

const PERIODOS = [7, 30, 90] as const;

export function ListaDeAvaliacoes({ systemAgentId }: { systemAgentId: string }) {
  const t = useT();
  const [dias, setDias] = useState<(typeof PERIODOS)[number]>(30);
  const [itens, setItens] = useState<AvaliacaoDoAtendimento[] | null>(null);
  const [erro, setErro] = useState(false);
  const [aberta, setAberta] = useState<AvaliacaoDoAtendimento | null>(null);

  useEffect(() => {
    let cancelado = false;
    setItens(null);
    setErro(false);
    const from = new Date(Date.now() - dias * 86_400_000).toISOString();
    apiClient
      .get<{ data: AvaliacaoDoAtendimento[] }>(
        `/api/v1/service-evaluations?system_agent_id=${encodeURIComponent(systemAgentId)}&from=${encodeURIComponent(from)}&limit=100`,
      )
      .then((r) => {
        if (!cancelado) setItens(r.data ?? []);
      })
      .catch(() => {
        if (!cancelado) setErro(true);
      });
    return () => {
      cancelado = true;
    };
  }, [systemAgentId, dias]);

  const rotuloDoPeriodo = (d: (typeof PERIODOS)[number]) =>
    d === 7 ? t("7 dias") : d === 30 ? t("30 dias") : t("90 dias");

  return (
    <div className="space-y-4">
      <div className="flex gap-2" role="group" aria-label={t("Período")}>
        {PERIODOS.map((d) => (
          <Button
            key={d}
            type="button"
            size="sm"
            variant={d === dias ? "default" : "outline"}
            aria-pressed={d === dias}
            onClick={() => setDias(d)}
          >
            {rotuloDoPeriodo(d)}
          </Button>
        ))}
      </div>

      {erro ? (
        <p className="text-sm text-destructive">{t("Não foi possível carregar as avaliações.")}</p>
      ) : itens === null ? (
        <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>
      ) : itens.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("Nenhuma avaliação neste período.")}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-2 font-medium">{t("Data")}</th>
                <th className="p-2 font-medium">{t("Funcionário")}</th>
                <th className="p-2 font-medium">{t("Contato")}</th>
                <th className="p-2 font-medium">{t("Nota")}</th>
                <th className="p-2 font-medium">{t("Classificação")}</th>
              </tr>
            </thead>
            <tbody>
              {itens.map((a) => {
                const cor = classesDaNota(a.nota_geral);
                return (
                  <tr
                    key={a.id}
                    tabIndex={0}
                    className="cursor-pointer border-t hover:bg-muted/50"
                    onClick={() => setAberta(a)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setAberta(a);
                      }
                    }}
                  >
                    <td className="p-2">{new Date(a.created_at).toLocaleDateString()}</td>
                    <td className="p-2">{a.user_nome ?? "—"}</td>
                    <td className="p-2">{a.contato_nome ?? "—"}</td>
                    <td className={`p-2 font-medium tabular-nums ${cor.texto}`}>{formatarNota(a.nota_geral)}</td>
                    <td className={`p-2 ${cor.texto}`}>{rotuloDaClassificacao(a.classificacao, t)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {aberta && <DetalheDaAvaliacao avaliacao={aberta} open onOpenChange={(o) => !o && setAberta(null)} />}
    </div>
  );
}
