"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

import type { FiltrosAtendimento, RespostaV2 } from "./tipos";

export type BlocoV2 = "visao-geral" | "atendentes" | "canais";

export function queryDosFiltros(f: FiltrosAtendimento): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
  return q.toString();
}

/** Busca um bloco do relatório. A chave inclui os filtros: trocar refaz a busca. */
export function useAtendimentoV2<T>(bloco: BlocoV2, filtros: FiltrosAtendimento) {
  const qs = queryDosFiltros(filtros);
  return useQuery({
    queryKey: ["relatorio-atendimento-v2", bloco, qs],
    queryFn: ({ signal }) => apiClient.get<RespostaV2<T>>(`/api/v1/reports/atendimento-v2/${bloco}?${qs}`, { signal }),
    // Troca de filtro mantém o painel anterior na tela até o novo chegar.
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}
