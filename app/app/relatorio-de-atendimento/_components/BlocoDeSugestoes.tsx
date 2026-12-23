"use client";

/**
 * Sugestões da IA para o período (Task 4): GET devolve as guardadas (ou null),
 * POST gera de novo. Prioridade é cor de token: alta = erro, média = aviso,
 * baixa = informação.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

import { Bloco } from "@/app/app/relatorios/_components/blocos/Blocos";

import { ROTA_DAS_CREDENCIAIS } from "./PainelDoChat";
import type { ContextoDoRelatorio } from "./RelatorioDeAtendimentoClient";
import { queryDosFiltros } from "./useAtendimentoV2";

export type Prioridade = "alta" | "media" | "baixa";
export type ItemSugestao = { titulo: string; problema: string; prova: string; acao: string; prioridade: Prioridade };
type Sugestoes = { id: string; itens: ItemSugestao[]; modelo: string; gerado_em: string } | null;

const ROTA = "/api/v1/reports/atendimento-v2/sugestoes";

const COR: Record<Prioridade, string> = {
  alta: "bg-error-bg text-error-fg",
  media: "bg-warning-bg text-warning-fg",
  baixa: "bg-info-bg text-info-fg",
};
const BORDA: Record<Prioridade, string> = { alta: "border-l-error", media: "border-l-warning", baixa: "border-l-info" };

function useRotuloDaPrioridade() {
  const t = useT();
  return (p: Prioridade) => (p === "alta" ? t("Prioridade alta") : p === "media" ? t("Prioridade média") : t("Prioridade baixa"));
}

export function BlocoDeSugestoes({ filtros }: ContextoDoRelatorio) {
  const t = useT();
  const rotulo = useRotuloDaPrioridade();
  const qc = useQueryClient();
  const qs = queryDosFiltros(filtros);
  const chave = ["relatorio-atendimento-v2", "sugestoes", qs];

  const consulta = useQuery({
    queryKey: chave,
    queryFn: ({ signal }) => apiClient.get<{ data: Sugestoes }>(`${ROTA}?${qs}`, { signal }),
    staleTime: 60_000,
    retry: false,
  });
  const gerar = useMutation({
    mutationFn: () => apiClient.post<{ data: Sugestoes }>(ROTA, filtros, { timeoutMs: 60_000 }),
    onSuccess: (r) => qc.setQueryData(chave, r),
  });

  const atuais = consulta.data?.data ?? null;
  const erro = (gerar.error ?? consulta.error) as unknown;
  const code = erro instanceof ApiError ? erro.code : erro ? "falha" : null;

  return (
    <Bloco
      titulo={t("Sugestões da IA")}
      descricao={t("O que melhorar no atendimento, com o número que justifica cada ponto.")}
      acao={
        <button
          type="button"
          onClick={() => gerar.mutate()}
          disabled={gerar.isPending}
          className="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-accent disabled:opacity-50"
        >
          {gerar.isPending ? t("Gerando…") : atuais ? t("Gerar de novo") : t("Gerar sugestões")}
        </button>
      }
    >
      {code ? <AvisoDasSugestoes code={code} /> : null}
      {gerar.isPending ? (
        <p role="status" className="animate-pulse text-sm text-text-muted motion-reduce:animate-none">
          {t("A IA está lendo os números do período. Isso leva alguns segundos.")}
        </p>
      ) : consulta.isLoading ? (
        <p role="status" className="text-sm text-text-muted">{t("Carregando…")}</p>
      ) : atuais && atuais.itens.length > 0 ? (
        <ul className="grid gap-3 md:grid-cols-2">
          {atuais.itens.map((s, i) => (
            <li key={i} className={`rounded-md border border-border border-l-4 ${BORDA[s.prioridade]} bg-surface p-4`} data-prioridade={s.prioridade}>
              <div className="mb-2 flex items-start justify-between gap-3">
                <h3 className="text-sm font-semibold">{s.titulo}</h3>
                <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${COR[s.prioridade]}`}>
                  {rotulo(s.prioridade)}
                </span>
              </div>
              <dl className="space-y-1.5 text-sm">
                <div><dt className="inline font-medium">{t("Problema:")} </dt><dd className="inline">{s.problema}</dd></div>
                <div><dt className="inline font-medium">{t("Prova:")} </dt><dd className="inline text-text-muted">{s.prova}</dd></div>
                <div><dt className="inline font-medium">{t("O que fazer:")} </dt><dd className="inline">{s.acao}</dd></div>
              </dl>
            </li>
          ))}
        </ul>
      ) : !code ? (
        <p className="text-sm text-text-muted">{t("Nenhuma sugestão para este período ainda. Gere para ver o que melhorar.")}</p>
      ) : null}
    </Bloco>
  );
}

function AvisoDasSugestoes({ code }: { code: string }) {
  const t = useT();
  if (code === "ia_sem_credencial") {
    return (
      <p role="alert" className="mb-3 rounded-md border border-warning bg-warning-bg px-3 py-2 text-sm text-warning-fg">
        {t("Configure uma chave de IA em IA › Credenciais para gerar sugestões.")}{" "}
        <Link href={ROTA_DAS_CREDENCIAIS} className="font-medium underline">{t("Abrir Credenciais")}</Link>
      </p>
    );
  }
  const texto =
    code === "relatorio_indisponivel" ? t("Peça ao administrador para atualizar o banco (migration 9136).")
    : code === "sem_sugestoes" ? t("A IA não trouxe sugestões válidas. Tente de novo.")
    : code === "ia_falhou" ? t("A IA não respondeu. Tente de novo em instantes.")
    : code === "rate_limited" ? t("Muitas gerações seguidas. Espere um minuto e tente de novo.")
    : t("Não foi possível carregar as sugestões. Tente de novo.");
  return (
    <p role="alert" className="mb-3 rounded-md border border-error bg-error-bg px-3 py-2 text-sm text-error-fg">
      {texto}
    </p>
  );
}
