"use client";

import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";

import { Bloco } from "@/app/app/relatorios/_components/blocos/Blocos";

import { EstadoDoBloco } from "./Estados";
import { formatarValor, type FormatoDoKpi } from "./Kpi";
import type { FiltrosAtendimento, LinhaAtendente } from "./tipos";
import { useAtendimentoV2 } from "./useAtendimentoV2";

type ChaveOrdenavel = Exclude<keyof LinhaAtendente, "user_id">;

export function ordenarAtendentes(
  linhas: LinhaAtendente[],
  chave: ChaveOrdenavel,
  desc: boolean,
  idioma?: string,
): LinhaAtendente[] {
  return [...linhas].sort((x, y) => {
    const a = x[chave];
    const b = y[chave];
    if (a === b) return 0;
    if (a === null) return 1; // vazio vai para o fim nos dois sentidos
    if (b === null) return -1;
    const r = typeof a === "string" && typeof b === "string" ? a.localeCompare(b, idioma) : (a as number) - (b as number);
    return desc ? -r : r;
  });
}

export function AbaAtendentes({ filtros }: { filtros: FiltrosAtendimento }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const [ordem, setOrdem] = useState<{ chave: ChaveOrdenavel; desc: boolean }>({ chave: "concluidos", desc: true });
  const { data, isLoading, isError } = useAtendimentoV2<LinhaAtendente[]>("atendentes", filtros);
  const indisponivel = !!data?.meta.indisponivel || (!!data && !data.data);
  if (isLoading || isError || indisponivel || !data?.data) {
    return <EstadoDoBloco isLoading={isLoading} isError={isError} indisponivel={indisponivel || (!isLoading && !isError)} />;
  }

  const colunas: { chave: ChaveOrdenavel; titulo: string; formato: FormatoDoKpi }[] = [
    { chave: "recebidos", titulo: t("Recebidos"), formato: "numero" },
    { chave: "assumidos", titulo: t("Assumidos"), formato: "numero" },
    { chave: "participacoes", titulo: t("Participações"), formato: "numero" },
    { chave: "concluidos", titulo: t("Concluídos"), formato: "numero" },
    { chave: "pendentes", titulo: t("Pendentes"), formato: "numero" },
    { chave: "transferencias_feitas", titulo: t("Transferiu"), formato: "numero" },
    { chave: "transferencias_recebidas", titulo: t("Recebeu por transferência"), formato: "numero" },
    { chave: "mensagens_humanas", titulo: t("Mensagens"), formato: "numero" },
    { chave: "primeira_resposta_media_s", titulo: t("1ª resposta (média)"), formato: "duracao" },
    { chave: "primeira_resposta_mediana_s", titulo: t("1ª resposta (mediana)"), formato: "duracao" },
    { chave: "nota_media_avaliacao", titulo: t("Nota média"), formato: "numero" },
  ];
  const linhas = ordenarAtendentes(data.data, ordem.chave, ordem.desc, idioma);

  function cabecalho(chave: ChaveOrdenavel, titulo: string, direita = true) {
    const ativa = ordem.chave === chave;
    return (
      <th
        key={chave}
        aria-sort={ativa ? (ordem.desc ? "descending" : "ascending") : "none"}
        className={`py-2 font-medium ${direita ? "text-right" : "text-left"}`}
      >
        <button
          type="button"
          onClick={() => setOrdem({ chave, desc: ativa ? !ordem.desc : true })}
          className={`inline-flex items-center gap-1 hover:text-text ${ativa ? "text-text" : ""}`}
        >
          {titulo}
          {ativa ? <span aria-hidden>{ordem.desc ? "▼" : "▲"}</span> : null}
        </button>
      </th>
    );
  }

  return (
    <Bloco
      titulo={t("Atendentes")}
      descricao={t("Recebido: a conversa caiu com a pessoa. Assumido: ela pegou. Participação: mandou ao menos uma mensagem. Concluído: encerrou.")}
    >
      {linhas.length === 0 ? (
        <p className="py-6 text-center text-sm text-text-muted">{t("Ninguém atendeu no período escolhido.")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-text-muted">
                {cabecalho("nome", t("Nome"), false)}
                {colunas.map((c) => cabecalho(c.chave, c.titulo))}
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.user_id} className="border-b border-border/60 last:border-0">
                  <td className="py-2.5 font-medium text-text">{l.nome ?? t("Pessoa sem nome")}</td>
                  {colunas.map((c) => (
                    <td key={c.chave} className="py-2.5 text-right tabular-nums">
                      {formatarValor(l[c.chave] as number | null, c.formato, idioma)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Bloco>
  );
}
