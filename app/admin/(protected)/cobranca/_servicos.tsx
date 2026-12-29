"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { milhoesParaTokens, tokensParaMilhoes } from "@/lib/cobranca/tokens";
import {
  esquemaDoServico,
  type CobrancaDeServico,
  type Contratacao,
  type EfeitoDeServico,
  type Servico,
  type SituacaoDaContratacao,
} from "@/lib/cobranca/servicos/vocabulario";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";

export type ContratacaoDaTela = Contratacao & { organizacao_nome: string };

interface Campos {
  nome: string;
  descricao: string;
  preco: string;
  cobranca: CobrancaDeServico;
  parcelas: string;
  alvo: string;
  efeito: EfeitoDeServico;
  tokens: string;
}

const VAZIO: Campos = { nome: "", descricao: "", preco: "", cobranca: "unica", parcelas: "1", alvo: "", efeito: "tokens", tokens: "" };

export const ROTULO_DA_SITUACAO: Record<SituacaoDaContratacao, string> = {
  aguardando_pagamento: "Aguardando pagamento",
  ativa: "Ativa",
  suspensa: "Suspensa",
  cancelada: "Cancelada",
  concluida: "Concluída",
};
export const ROTULO_DO_EFEITO: Record<EfeitoDeServico, string> = {
  tokens: "Tokens de IA",
  usuario_adicional: "Usuário adicional",
  outro: "Outro (entrega manual)",
};

const centavos = (v: string) => Math.round(Number(v.replace(",", ".")) * 100);
const decimal = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

function corpoDoServico(c: Campos) {
  return {
    nome: c.nome.trim(),
    descricao: c.descricao.trim() === "" ? null : c.descricao.trim(),
    preco_cents: centavos(c.preco),
    cobranca: c.cobranca,
    parcelas_max: c.cobranca === "mensal" ? 1 : Number(c.parcelas),
    efeito: c.efeito,
    tokens_quantidade: c.efeito === "tokens" ? (milhoesParaTokens(c.tokens) ?? 0) : null,
    organizacao_alvo: c.alvo === "" ? null : c.alvo,
  };
}

function camposDe(s: Servico): Campos {
  return {
    nome: s.nome,
    descricao: s.descricao ?? "",
    preco: decimal(s.preco_cents),
    cobranca: s.cobranca,
    parcelas: String(s.parcelas_max),
    alvo: s.organizacao_alvo ?? "",
    efeito: s.efeito,
    tokens: s.tokens_quantidade === null ? "" : String(s.tokens_quantidade / 1_000_000).replace(".", ","),
  };
}

/**
 * Aba Serviços do painel de Cobrança (migration 9141): o revendedor cadastra o
 * que a empresa pode contratar pelo menu "Serviços" (tokens, usuário adicional
 * ou entrega manual), e acompanha as contratações. Quem recusa de verdade é a
 * rota; o formulário só evita a ida e volta no erro óbvio.
 */
export function ServicosDaInstalacao({
  servicos,
  contratacoes,
  organizacoes,
}: {
  servicos: readonly Servico[];
  contratacoes: readonly ContratacaoDaTela[];
  organizacoes: ReadonlyArray<{ id: string; display_name: string }>;
}) {
  const t = useT();
  const idioma = useIdioma();
  const router = useRouter();
  const [campos, setCampos] = useState<Campos>(VAZIO);
  const [editando, setEditando] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const brl = new Intl.NumberFormat(idioma, { style: "currency", currency: "BRL" });
  const data = new Intl.DateTimeFormat(idioma, { dateStyle: "short", timeZone: "UTC" });
  const nomeDaOrg = new Map(organizacoes.map((o) => [o.id, o.display_name]));
  const campo = (k: "nome" | "descricao" | "preco" | "tokens") => ({
    value: campos[k],
    onChange: (e: ChangeEvent<HTMLInputElement>) => setCampos({ ...campos, [k]: e.target.value }),
  });

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const corpo = corpoDoServico(campos);
    if (!esquemaDoServico.safeParse(corpo).success) {
      toast.error(t("Confira os campos do serviço: nome, preço e, para tokens, a quantidade."));
      return;
    }
    setSalvando(true);
    try {
      if (editando) await apiClient.patch(`/api/v1/admin/cobranca/servicos/${editando}`, corpo);
      else await apiClient.post("/api/v1/admin/cobranca/servicos", corpo);
      toast.success(t("Serviço salvo."));
      setCampos(VAZIO);
      setEditando(null);
      router.refresh();
    } catch (err) {
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  async function acao(fn: () => Promise<unknown>, sucesso: string) {
    try {
      await fn();
      toast.success(t(sucesso));
      router.refresh();
    } catch (err) {
      showApiError(err);
    }
  }

  const resumoDaCobranca = (s: Pick<Servico, "cobranca" | "parcelas_max">) =>
    s.cobranca === "mensal"
      ? t("por mês")
      : s.parcelas_max > 1
        ? t("em até {n}x no cartão").replace("{n}", String(s.parcelas_max))
        : t("à vista");

  return (
    <div className="space-y-8">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
        <form onSubmit={salvar} className="space-y-3 rounded-lg border p-4" aria-label={editando ? t("Editar serviço") : t("Novo serviço")}>
          <h3 className="text-sm font-semibold">{editando ? t("Editar serviço") : t("Novo serviço")}</h3>
          <div className="space-y-1">
            <Label htmlFor="servico-nome">{t("Nome do serviço")}</Label>
            <Input id="servico-nome" maxLength={120} {...campo("nome")} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="servico-descricao">{t("Descrição")}</Label>
            <Input id="servico-descricao" maxLength={2000} {...campo("descricao")} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="servico-preco">{t("Preço (R$)")}</Label>
              <Input id="servico-preco" inputMode="decimal" {...campo("preco")} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="servico-cobranca">{t("Cobrança")}</Label>
              <select
                id="servico-cobranca"
                className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                value={campos.cobranca}
                onChange={(e) => setCampos({ ...campos, cobranca: e.target.value as CobrancaDeServico })}
              >
                <option value="unica">{t("Única")}</option>
                <option value="mensal">{t("Mensal")}</option>
              </select>
            </div>
          </div>
          {campos.cobranca === "unica" && (
            <div className="space-y-1">
              <Label htmlFor="servico-parcelas">{t("Parcelas no cartão (máximo)")}</Label>
              <select
                id="servico-parcelas"
                className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                value={campos.parcelas}
                onChange={(e) => setCampos({ ...campos, parcelas: e.target.value })}
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={String(n)}>{n === 1 ? t("à vista") : `${n}x`}</option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">{t("Parcelas só valem no Asaas, no cartão. Na Stripe a cobrança é sempre à vista.")}</p>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="servico-alvo">{t("Quem vê")}</Label>
            <select
              id="servico-alvo"
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              value={campos.alvo}
              onChange={(e) => setCampos({ ...campos, alvo: e.target.value })}
            >
              <option value="">{t("Todas as empresas")}</option>
              {organizacoes.map((o) => (
                <option key={o.id} value={o.id}>{o.display_name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="servico-efeito">{t("O que a empresa recebe")}</Label>
            <select
              id="servico-efeito"
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              value={campos.efeito}
              onChange={(e) => setCampos({ ...campos, efeito: e.target.value as EfeitoDeServico })}
            >
              {(Object.keys(ROTULO_DO_EFEITO) as EfeitoDeServico[]).map((ef) => (
                <option key={ef} value={ef}>{t(ROTULO_DO_EFEITO[ef])}</option>
              ))}
            </select>
          </div>
          {campos.efeito === "tokens" && (
            <div className="space-y-1">
              <Label htmlFor="servico-tokens">{t("Tokens de IA (em milhões)")}</Label>
              <Input id="servico-tokens" inputMode="decimal" {...campo("tokens")} />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={salvando}>
              {editando ? t("Salvar alterações") : t("Salvar serviço")}
            </Button>
            {editando && (
              <Button type="button" variant="ghost" onClick={() => { setEditando(null); setCampos(VAZIO); }}>
                {t("Cancelar edição")}
              </Button>
            )}
          </div>
        </form>

        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {t("O efeito e a cobrança de um serviço travam quando alguém o contrata. Quem já contratou segue pagando o preço da contratação.")}
          </p>
          {servicos.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("Nenhum serviço ainda. Crie o primeiro no formulário: as empresas o veem em Serviços › Contratar serviços.")}
            </p>
          ) : (
            <ul className="space-y-2">
              {servicos.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium">
                      {s.nome}
                      {s.arquivado_em && <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-xs">{t("Arquivado")}</span>}
                    </p>
                    <p className="text-muted-foreground">
                      {brl.format(s.preco_cents / 100)} {resumoDaCobranca(s)} · {t(ROTULO_DO_EFEITO[s.efeito])}
                      {s.efeito === "tokens" && s.tokens_quantidade !== null && ` · ${tokensParaMilhoes(s.tokens_quantidade)}`}
                    </p>
                    <p className="text-muted-foreground">
                      {t("Quem vê")}: {s.organizacao_alvo === null ? t("Todas as empresas") : (nomeDaOrg.get(s.organizacao_alvo) ?? "—")}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => { setEditando(s.id); setCampos(camposDe(s)); }}>
                      {t("Editar")}
                    </Button>
                    {!s.arquivado_em && (
                      <Button size="sm" variant="outline" onClick={() => acao(() => apiClient.delete(`/api/v1/admin/cobranca/servicos/${s.id}`), "Serviço arquivado.")}>
                        {t("Arquivar")}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{t("Contratações")}</h3>
        {contratacoes.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("Nenhuma contratação ainda.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="py-2 pr-4 font-medium">{t("Empresa")}</th>
                  <th className="pr-4 font-medium">{t("Serviço")}</th>
                  <th className="pr-4 font-medium">{t("Situação")}</th>
                  <th className="pr-4 font-medium">{t("Próximo vencimento")}</th>
                  <th><span className="sr-only">{t("Ações")}</span></th>
                </tr>
              </thead>
              <tbody>
                {contratacoes.map((c) => {
                  const cancelavel = c.cobranca === "mensal" && (c.situacao === "ativa" || c.situacao === "suspensa") && !c.cancelar_no_fim;
                  const aEntregar = c.efeito === "outro" && c.entregue_em === null && (c.situacao === "concluida" || c.situacao === "ativa");
                  return (
                    <tr key={c.id} className="border-t">
                      <td className="py-2 pr-4">{c.organizacao_nome}</td>
                      <td className="pr-4">{c.nome_snapshot}</td>
                      <td className="pr-4">
                        {t(ROTULO_DA_SITUACAO[c.situacao])}
                        {c.cancelar_no_fim && ` · ${t("cancela no vencimento")}`}
                        {aEntregar && ` · ${t("a entregar")}`}
                      </td>
                      <td className="pr-4">{c.proximo_vencimento ? data.format(new Date(`${c.proximo_vencimento}T00:00:00Z`)) : "—"}</td>
                      <td className="py-1">
                        <div className="flex flex-wrap gap-2">
                          {cancelavel && (
                            <Button size="sm" variant="outline" onClick={() => acao(() => apiClient.post(`/api/v1/admin/cobranca/servicos/contratacoes/${c.id}/cancelar`, {}), "Contratação cancelada.")}>
                              {t("Cancelar")}
                            </Button>
                          )}
                          {aEntregar && (
                            <Button size="sm" variant="outline" onClick={() => acao(() => apiClient.post(`/api/v1/admin/cobranca/servicos/contratacoes/${c.id}/entregue`, {}), "Marcado como entregue.")}>
                              {t("Marcar entregue")}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
