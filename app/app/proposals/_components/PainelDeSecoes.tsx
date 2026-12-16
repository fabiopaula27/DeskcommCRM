"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Check, Plus, X } from "lucide-react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { MAX_SECOES, MAX_TITULO_SECAO, SECOES_PADRAO, type SecaoLivre } from "@/lib/propostas/estrutura";

export interface PainelDeSecoesProps {
  propostaId: string;
  /** `null` = a proposta ainda usa as seções do modelo. */
  secoes: SecaoLivre[] | null;
  /**
   * As seções que o documento mostra AGORA (as do modelo, quando `secoes` é
   * nula). Viram o snapshot da primeira ação e a fonte do texto de uma seção
   * nova com o mesmo título.
   */
  carregarSecoesAtuais: () => Promise<SecaoLivre[]>;
  /**
   * As seções do MODELO da proposta, independentes de `secoes`: fonte do texto
   * de TODA seção adicionada do catálogo (mesmo título), não só da primeira.
   */
  carregarSecoesDoModelo: () => Promise<SecaoLivre[]>;
  desabilitado?: boolean;
  onAlterado: (secoes: SecaoLivre[]) => void;
}

function novoIdPersonalizado(): string {
  return `custom_${crypto.randomUUID()}`;
}

const mesmoTitulo = (a: string, b: string) => a.trim().toLocaleLowerCase("pt-BR") === b.trim().toLocaleLowerCase("pt-BR");

/**
 * Painel lateral das seções livres: escolher do catálogo, criar uma
 * personalizada, remover e reordenar. Toda ação grava a lista INTEIRA pelo
 * PATCH de `/documento`; com `secoes` nula, a primeira ação grava antes o
 * snapshot do que a pessoa está vendo — sem isso o documento trocaria de
 * conteúdo debaixo dela.
 */
/** A Aprovação dos modelos antigos tem id `approval`; a do painel, `aprovacao`. São a mesma seção. */
const IDS_EQUIVALENTES: Record<string, string> = { approval: "aprovacao" };
function mesmaSecao(a: string, b: string): boolean {
  return (IDS_EQUIVALENTES[a] ?? a) === (IDS_EQUIVALENTES[b] ?? b);
}

export function PainelDeSecoes({ propostaId, secoes, carregarSecoesAtuais, carregarSecoesDoModelo, desabilitado = false, onAlterado }: PainelDeSecoesProps) {
  const t = useT();
  const [ocupado, setOcupado] = useState(false);
  const [tituloPersonalizado, setTituloPersonalizado] = useState("");

  const atuais = secoes ?? [];

  async function gravar(lista: SecaoLivre[]) {
    await apiClient.patch(`/api/v1/proposals/${propostaId}/documento`, { secoes: lista });
  }

  async function aplicar(
    acao: (base: SecaoLivre[], doModelo: SecaoLivre[]) => SecaoLivre[],
    precisaDoModelo = false,
  ) {
    setOcupado(true);
    try {
      let base = secoes;
      if (base === null) {
        base = (await carregarSecoesAtuais()).slice(0, MAX_SECOES);
        await gravar(base);
      }
      // Sem o modelo (rota falhou, proposta sem modelo), a seção nasce vazia.
      const doModelo = precisaDoModelo ? await carregarSecoesDoModelo().catch(() => []) : [];
      const nova = acao(base, doModelo);
      await gravar(nova);
      onAlterado(nova);
    } catch (e) {
      showApiError(e);
    } finally {
      setOcupado(false);
    }
  }

  function adicionarPadrao(id: string, titulo: string, textoPadrao?: string) {
    void aplicar((base, doModelo) => {
      if (base.some((s) => mesmaSecao(s.id, id)) || base.length >= MAX_SECOES) return base;
      const texto = doModelo.find((s) => mesmoTitulo(s.titulo, titulo))?.texto ?? textoPadrao ?? "";
      return [...base, { id, titulo, texto }];
    }, true);
  }

  function adicionarPersonalizada() {
    const titulo = tituloPersonalizado.trim() || t("Seção personalizada");
    void aplicar((base) => (base.length >= MAX_SECOES ? base : [...base, { id: novoIdPersonalizado(), titulo, texto: "" }]));
    setTituloPersonalizado("");
  }

  function remover(id: string) {
    void aplicar((base) => base.filter((s) => s.id !== id));
  }

  function mover(id: string, delta: -1 | 1) {
    void aplicar((base) => {
      const i = base.findIndex((s) => s.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= base.length) return base;
      const copia = base.slice();
      [copia[i], copia[j]] = [copia[j]!, copia[i]!];
      return copia;
    });
  }

  const travado = desabilitado || ocupado;

  return (
    <aside aria-label={t("Seções do documento")} className="space-y-4 rounded-lg border p-3 text-sm">
      <div>
        <h3 className="mb-2 font-semibold">{t("Seções do documento")}</h3>
        {atuais.length === 0 ? (
          <p className="text-muted-foreground">
            {secoes === null ? t("Usando as seções do modelo.") : t("Nenhuma seção escolhida.")}
          </p>
        ) : (
          <ol className="space-y-1" aria-label={t("Seções atuais")}>
            {atuais.map((s, idx) => (
              <li key={s.id} className="flex items-center gap-1" data-testid="secao-atual">
                <span className="flex-1 truncate">{s.titulo}</span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={travado || idx === 0}
                  aria-label={t("Subir {secao}").replace("{secao}", s.titulo)}
                  onClick={() => mover(s.id, -1)}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={travado || idx === atuais.length - 1}
                  aria-label={t("Descer {secao}").replace("{secao}", s.titulo)}
                  onClick={() => mover(s.id, 1)}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={travado}
                  aria-label={t("Remover {secao}").replace("{secao}", s.titulo)}
                  onClick={() => remover(s.id)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div>
        <h4 className="mb-2 font-medium">{t("Adicionar seção")}</h4>
        <ul className="space-y-1">
          {SECOES_PADRAO.map((p) => {
            const presente = atuais.some((s) => mesmaSecao(s.id, p.id));
            return (
              <li key={p.id} className="flex items-center gap-1">
                {presente ? (
                  <>
                    <span className="flex flex-1 items-center gap-1 text-muted-foreground">
                      <Check className="h-4 w-4 text-primary" aria-label={t("Já no documento")} />
                      {t(p.titulo)}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={travado}
                      aria-label={t("Remover {secao}").replace("{secao}", t(p.titulo))}
                      onClick={() => remover(p.id)}
                    >
                      {t("Remover")}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-auto flex-1 justify-start px-1 py-1"
                    disabled={travado}
                    onClick={() => adicionarPadrao(p.id, p.titulo, p.textoPadrao)}
                  >
                    <Plus className="mr-1 h-4 w-4" />
                    {t(p.titulo)}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex gap-1">
          <Input
            aria-label={t("Título da seção personalizada")}
            placeholder={t("Seção personalizada")}
            maxLength={MAX_TITULO_SECAO}
            value={tituloPersonalizado}
            disabled={travado}
            onChange={(e) => setTituloPersonalizado(e.target.value)}
          />
          <Button type="button" size="sm" variant="outline" disabled={travado} onClick={adicionarPersonalizada}>
            {t("Adicionar")}
          </Button>
        </div>
      </div>
    </aside>
  );
}
