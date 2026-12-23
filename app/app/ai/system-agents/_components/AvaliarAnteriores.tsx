"use client";
/**
 * Botão "Avaliar conversas antigas agora" (spec 2026-12-23). Abre um diálogo:
 * escolhe o período, mostra a prévia (GET), confirma (POST) e mostra o
 * resultado com uma prévia nova. O limite diário da avaliação vale aqui também;
 * o que não couber hoje segue nos próximos dias pelo cron.
 */
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { JANELA_DIAS_MAX, JANELA_DIAS_MIN, JANELA_DIAS_PADRAO } from "@/lib/avaliacao-atendimento/config";

export type Previa = {
  total: number;
  total_limitado: boolean;
  cabem_hoje: number;
  limite_diario: number;
  ja_avaliadas: number;
};

export type Resultado = {
  enfileiradas: number;
  ja_na_fila: number;
  ha_mais: boolean | null;
  cabem_hoje: number;
};

type Traduzir = (s: string) => string;

const diasValidos = (n: number) => Number.isInteger(n) && n >= JANELA_DIAS_MIN && n <= JANELA_DIAS_MAX;

/** Mensagem clara por código de erro — literais, para o guarda de i18n. */
export function mensagemDeErro(e: unknown, t: Traduzir): string {
  if (!(e instanceof ApiError)) return t("Não foi possível falar com o servidor. Tente de novo.");
  if (e.status === 429) return t("Muitos pedidos seguidos. Espere um minuto e tente de novo.");
  if (e.status === 403) {
    if (e.code === "forbidden_role") return t("Só administradores podem avaliar conversas anteriores.");
    if (e.code === "mfa_required") return t("Confirme a verificação em duas etapas para continuar.");
    if (e.code === "org_suspended") return t("A conta desta empresa está suspensa.");
    return t("Sem permissão para esta ação.");
  }
  if (e.status === 404) return t("Agente não encontrado. Recarregue a página.");
  if (e.status === 409) {
    const motivo = e.details?.motivo;
    if (motivo === "desligado") return t("Ligue o agente e salve antes de avaliar conversas anteriores.");
    if (motivo === "nao_e_atendimento") return t("Só o agente de atendimento avalia conversas.");
    return t("O agente não pode avaliar agora. Recarregue a página.");
  }
  if (e.status === 422) return t("Use um período entre 7 e 90 dias.");
  if (e.status === 400) return t("Pedido inválido. Recarregue a página.");
  return t("Algo deu errado no servidor. Tente de novo em alguns minutos.");
}

interface Props {
  agentId: string;
  canEdit: boolean;
  janelaInicial?: number;
}

export function AvaliarAnteriores({ agentId, canEdit, janelaInicial }: Props) {
  const t = useT();
  const [aberto, setAberto] = React.useState(false);
  const [dias, setDias] = React.useState<number>(
    diasValidos(janelaInicial ?? NaN) ? (janelaInicial as number) : JANELA_DIAS_PADRAO,
  );
  const [previa, setPrevia] = React.useState<Previa | null>(null);
  const [carregando, setCarregando] = React.useState(false);
  const [enviando, setEnviando] = React.useState(false);
  const [erro, setErro] = React.useState<string | null>(null);
  const [resultado, setResultado] = React.useState<Resultado | null>(null);
  const enviandoRef = React.useRef(false);
  /** Só a resposta do pedido mais recente atualiza a tela. */
  const pedidoRef = React.useRef(0);
  const url = `/api/v1/ai/system-agents/${agentId}/avaliar-anteriores`;

  const buscarPrevia = React.useCallback(
    async (n: number) => {
      const meu = ++pedidoRef.current;
      if (!diasValidos(n)) {
        setPrevia(null);
        setCarregando(false);
        return;
      }
      setCarregando(true);
      try {
        const res = await apiClient.get<{ data: Previa }>(`${url}?dias=${n}`);
        if (meu !== pedidoRef.current) return;
        setPrevia(res.data);
      } catch (e) {
        if (meu !== pedidoRef.current) return;
        setPrevia(null);
        setErro(mensagemDeErro(e, t));
      } finally {
        if (meu === pedidoRef.current) setCarregando(false);
      }
    },
    [url, t],
  );

  React.useEffect(() => {
    if (!aberto) return;
    const h = setTimeout(() => void buscarPrevia(dias), 300);
    return () => clearTimeout(h);
  }, [aberto, dias, buscarPrevia]);

  function abrir(v: boolean) {
    if (!v && enviandoRef.current) return;
    if (v) {
      setDias(diasValidos(janelaInicial ?? NaN) ? (janelaInicial as number) : JANELA_DIAS_PADRAO);
      setPrevia(null);
      setCarregando(true);
    } else {
      pedidoRef.current++;
      setCarregando(false);
    }
    setResultado(null);
    setErro(null);
    setAberto(v);
  }

  async function confirmar() {
    if (enviandoRef.current || !diasValidos(dias)) return;
    enviandoRef.current = true;
    setEnviando(true);
    setErro(null);
    try {
      const res = await apiClient.post<{ data: Resultado }>(url, { dias });
      enviandoRef.current = false;
      setEnviando(false);
      setResultado(res.data);
    } catch (e) {
      enviandoRef.current = false;
      setEnviando(false);
      setErro(mensagemDeErro(e, t));
      return;
    }
    await buscarPrevia(dias);
  }

  const totalTexto = previa ? (previa.total_limitado ? `${previa.total}+` : String(previa.total)) : "";
  const nadaAFazer = !previa || previa.total === 0 || previa.cabem_hoje === 0;

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <p className="text-sm text-muted-foreground">
        {t("Quer notas de conversas que já terminaram? O agente avalia as antigas respeitando o limite diário.")}
      </p>
      <div>
        <Button type="button" variant="outline" disabled={!canEdit} onClick={() => abrir(true)}>
          {t("Avaliar conversas antigas agora")}
        </Button>
      </div>

      <Dialog open={aberto} onOpenChange={abrir}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Avaliar conversas antigas")}</DialogTitle>
            <DialogDescription>
              {t("Conversas já avaliadas ficam de fora. Cada avaliação usa a chave de IA da organização.")}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Label htmlFor="sa-anteriores-dias">{t("Conversas dos últimos")}</Label>
              <Input
                id="sa-anteriores-dias"
                type="number"
                min={JANELA_DIAS_MIN}
                max={JANELA_DIAS_MAX}
                className="w-20"
                value={Number.isNaN(dias) ? "" : dias}
                disabled={enviando}
                onChange={(e) => {
                  setDias(e.target.value === "" ? NaN : Number(e.target.value));
                  setResultado(null);
                  setErro(null);
                  setPrevia(null);
                  setCarregando(true);
                }}
              />
              <span>{t("dias")}</span>
            </div>
            {!diasValidos(dias) ? (
              <p className="text-xs text-destructive">{t("Use um período entre 7 e 90 dias.")}</p>
            ) : null}

            <div className="rounded-md bg-muted px-3 py-3 text-sm" aria-live="polite" data-testid="previa">
              {carregando ? (
                <span className="text-muted-foreground">{t("Contando conversas…")}</span>
              ) : previa ? (
                previa.total === 0 ? (
                  <span>{t("Nenhuma conversa nova para avaliar neste período.")}</span>
                ) : (
                  <div className="flex flex-col gap-1">
                    <span>
                      <strong className="text-base tabular-nums">{totalTexto}</strong> {t("conversas")};{" "}
                      <strong className="tabular-nums">{previa.cabem_hoje}</strong>{" "}
                      {t("cabem hoje no limite diário; o resto segue nos próximos dias.")}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {t("Limite diário:")} {previa.limite_diario}; {t("já avaliadas no período:")}{" "}
                      {previa.ja_avaliadas}
                    </span>
                    {previa.cabem_hoje === 0 ? (
                      <span className="text-xs">
                        {t("O limite de hoje acabou. Amanhã o agente continua sozinho.")}
                      </span>
                    ) : null}
                  </div>
                )
              ) : null}
            </div>

            {resultado ? (
              resultado.enfileiradas === 0 && resultado.ja_na_fila > 0 ? (
                <p className="text-sm" role="status">
                  {t("Nada novo entrou:")} <strong className="tabular-nums">{resultado.ja_na_fila}</strong>{" "}
                  {t("já estavam na fila.")}
                </p>
              ) : (
                <p className="text-sm" role="status">
                  <strong className="tabular-nums">{resultado.enfileiradas}</strong>{" "}
                  {t("conversas entraram na fila de avaliação.")}
                  {resultado.ja_na_fila > 0 ? ` ${resultado.ja_na_fila} ${t("já estavam na fila.")}` : ""}
                </p>
              )
            ) : null}
            {erro ? (
              <p className="text-sm text-destructive" role="alert">
                {erro}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" disabled={enviando} onClick={() => abrir(false)}>
              {t("Fechar")}
            </Button>
            <Button
              type="button"
              disabled={!canEdit || enviando || carregando || !diasValidos(dias) || nadaAFazer}
              onClick={() => void confirmar()}
            >
              {enviando ? t("Enviando…") : t("Avaliar agora")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
