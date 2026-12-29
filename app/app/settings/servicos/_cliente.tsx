"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { Contratacao, Servico, SituacaoDaContratacao } from "@/lib/cobranca/servicos/vocabulario";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";

interface Dados {
  servicos: Servico[];
  contratacoes: Contratacao[];
  provedor_configurado: boolean;
  parcelas_disponiveis: boolean;
  exige_documento: boolean;
}

const SITUACAO: Record<SituacaoDaContratacao, string> = {
  aguardando_pagamento: "Aguardando pagamento",
  ativa: "Ativa",
  suspensa: "Suspensa",
  cancelada: "Cancelada",
  concluida: "Concluída",
};

function novaChave(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
        (Number(c) ^ (Math.floor(Math.random() * 256) & (15 >> (Number(c) / 4)))).toString(16),
      );
}

/**
 * O menu Serviços da empresa. "Contratar" gera uma `Idempotency-Key` por
 * clique — a chave não protege contra o clique duplo. Quem protege é o botão
 * desabilitado enquanto o pedido corre e, no servidor, o unique da mensalidade
 * viva (duas abas recebem 409 `ja_contratado`, com o link da cobrança aberta).
 * Uma chave fixa por serviço não serviria: o recibo de uma recusa (ex.: falta
 * o CPF) seria repetido, e o corpo corrigido daria conflito. Leva ao pagamento
 * no provedor. Na volta (`?servico=<id>`), relê o pagamento — o estado vem do
 * provedor, nunca da URL.
 */
export function ServicosDoCliente() {
  const t = useT();
  const idioma = useIdioma();
  const router = useRouter();
  const pathname = usePathname();
  const busca = useSearchParams();
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState(false);
  const [parcelas, setParcelas] = useState<Record<string, number>>({});
  const [documento, setDocumento] = useState("");
  const [enviando, setEnviando] = useState<string | null>(null);
  const brl = new Intl.NumberFormat(idioma, { style: "currency", currency: "BRL" });
  const data = new Intl.DateTimeFormat(idioma, { dateStyle: "short", timeZone: "UTC" });
  const dia = (v: string) => data.format(new Date(`${v}T00:00:00Z`));

  const carregar = useCallback(async () => {
    try {
      const r = await apiClient.get<{ data: Dados }>("/api/v1/cobranca/servicos");
      setDados(r.data);
      setErro(false);
    } catch {
      setErro(true);
    }
  }, []);

  const voltouDe = busca?.get("servico") ?? null;
  useEffect(() => {
    void (async () => {
      if (voltouDe) {
        try {
          await apiClient.post(`/api/v1/cobranca/servicos/contratacoes/${encodeURIComponent(voltouDe)}/sincronizar`, {});
        } catch {
          // A rodada relê depois; a tela mostra o que o banco sabe agora.
        }
        router.replace(pathname ?? "/app/settings/servicos");
      }
      await carregar();
    })();
  }, [voltouDe, carregar, router, pathname]);

  async function contratar(s: Servico) {
    setEnviando(s.id);
    try {
      const corpo: { parcelas: number; documento?: string } = { parcelas: parcelas[s.id] ?? 1 };
      if (dados?.exige_documento && documento.trim() !== "") corpo.documento = documento.trim();
      const r = await apiClient.post<{ data: { contratacao_id: string; url: string } }>(
        `/api/v1/cobranca/servicos/${s.id}/contratar`,
        corpo,
        { idempotencyKey: novaChave() },
      );
      window.location.assign(r.data.url);
    } catch (e) {
      showApiError(e);
      setEnviando(null);
    }
  }

  async function cancelar(c: Contratacao) {
    try {
      await apiClient.post(`/api/v1/cobranca/servicos/contratacoes/${c.id}/cancelar`, {});
      toast.success(t("Cancelamento registrado."));
      await carregar();
    } catch (e) {
      showApiError(e);
    }
  }

  if (erro) return <p className="text-sm text-error-fg">{t("Não foi possível carregar os serviços.")}</p>;
  if (!dados) return <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>;

  const resumo = (s: Servico) =>
    s.cobranca === "mensal"
      ? t("por mês")
      : dados.parcelas_disponiveis && s.parcelas_max > 1
        ? t("em até {n}x no cartão").replace("{n}", String(s.parcelas_max))
        : t("à vista");

  return (
    <div className="space-y-8">
      {!dados.provedor_configurado && (
        <p role="status" className="rounded-md border px-3 py-2 text-sm text-muted-foreground">
          {t("O pagamento ainda não foi configurado pelo seu fornecedor. Os serviços aparecem aqui, mas a contratação fica disponível quando ele terminar.")}
        </p>
      )}
      {dados.exige_documento && dados.provedor_configurado && dados.servicos.length > 0 && (
        <div className="max-w-sm space-y-1">
          <Label htmlFor="servicos-documento">{t("CPF ou CNPJ de quem paga")}</Label>
          <Input id="servicos-documento" inputMode="numeric" value={documento} onChange={(e) => setDocumento(e.target.value)} />
          <p className="text-xs text-muted-foreground">{t("O provedor de pagamento exige para emitir a cobrança. Não guardamos este número.")}</p>
        </div>
      )}

      <section className="space-y-3" aria-label={t("Catálogo")}>
        {dados.servicos.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("Nenhum serviço disponível no momento.")}</p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {dados.servicos.map((s) => (
              <li key={s.id} className="space-y-2 rounded-lg border p-4" aria-label={s.nome}>
                <p className="font-medium">{s.nome}</p>
                {s.descricao && <p className="text-sm text-muted-foreground">{s.descricao}</p>}
                <p className="text-sm">
                  {brl.format(s.preco_cents / 100)} <span className="text-muted-foreground">{resumo(s)}</span>
                </p>
                {dados.parcelas_disponiveis && s.cobranca === "unica" && s.parcelas_max > 1 && (
                  <div className="space-y-1">
                    <Label htmlFor={`parcelas-${s.id}`}>{t("Parcelas")}</Label>
                    <select
                      id={`parcelas-${s.id}`}
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                      value={parcelas[s.id] ?? 1}
                      onChange={(e) => setParcelas({ ...parcelas, [s.id]: Number(e.target.value) })}
                    >
                      {Array.from({ length: s.parcelas_max }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>{n === 1 ? t("à vista") : `${n}x`}</option>
                      ))}
                    </select>
                  </div>
                )}
                <Button
                  size="sm"
                  disabled={!dados.provedor_configurado || enviando !== null}
                  onClick={() => contratar(s)}
                >
                  {enviando === s.id ? t("Abrindo pagamento…") : t("Contratar")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">{t("Meus serviços")}</h2>
        {dados.contratacoes.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("Você ainda não contratou nenhum serviço.")}</p>
        ) : (
          <ul className="space-y-2">
            {dados.contratacoes.map((c) => {
              const cancelavel =
                c.situacao === "aguardando_pagamento" ||
                (c.cobranca === "mensal" && (c.situacao === "ativa" || c.situacao === "suspensa") && !c.cancelar_no_fim);
              return (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                  <div className="space-y-0.5">
                    <p className="font-medium">{c.nome_snapshot}</p>
                    <p className="text-muted-foreground">
                      {t(SITUACAO[c.situacao])}
                      {c.cobranca === "mensal" && c.proximo_vencimento && !c.cancelar_no_fim && c.situacao !== "cancelada" &&
                        ` · ${t("Próximo vencimento")}: ${dia(c.proximo_vencimento)}`}
                    </p>
                    {c.cancelar_no_fim && c.proximo_vencimento && c.situacao !== "cancelada" && (
                      <p className="text-muted-foreground">{t("Continua ativo até {data}.").replace("{data}", dia(c.proximo_vencimento))}</p>
                    )}
                  </div>
                  {cancelavel && (
                    <Button size="sm" variant="outline" onClick={() => cancelar(c)}>
                      {t("Cancelar")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
