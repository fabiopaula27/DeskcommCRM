"use client";

/**
 * Seção "Produtos" do painel do negócio: lista, total, adicionar do catálogo,
 * definir o preço depois do orçamento, marcar vendido, remover — e "Usar como
 * valor do negócio" (o valor NÃO muda sozinho).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { useEditLead } from "@/hooks/kanban/useUpdateLead";
import { apiClient } from "@/lib/api/client";
import { formatValorDoNegocio, MOEDA_PADRAO } from "@/lib/money";
import { subtotalDoItem, totalDosItens, type ItemDoNegocio } from "@/lib/negocios/produtos-do-negocio";
import { precoParaCentavos, type Produto } from "@/lib/schemas/produtos";
import { PencilSimple, Plus, ShoppingCart, Trash } from "@/lib/ui/icons";

const chave = (leadId: string) => ["produtos-do-negocio", leadId] as const;

function dinheiro(cents: number, moeda: string | null) {
  return formatValorDoNegocio(cents, moeda ?? MOEDA_PADRAO);
}

function centavosParaCampo(cents: number | null): string {
  if (cents === null) return "";
  return (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function ProdutosDoNegocio({
  leadId,
  pipelineId,
  moeda,
  podeEditar,
}: {
  leadId: string;
  pipelineId: string;
  moeda: string | null;
  podeEditar: boolean;
}) {
  const t = useT();
  const qc = useQueryClient();
  const itens = useQuery({
    queryKey: chave(leadId),
    queryFn: async () =>
      (await apiClient.get<{ data: { disponivel: boolean; itens: ItemDoNegocio[] } }>(`/api/v1/leads/${leadId}/produtos`)).data,
  });
  const recarregar = () => {
    qc.invalidateQueries({ queryKey: chave(leadId) });
    qc.invalidateQueries({ queryKey: ["produtos-do-contato"] });
    qc.invalidateQueries({ queryKey: ["board"] });
  };
  const editarItem = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) =>
      apiClient.patch(`/api/v1/leads/${leadId}/produtos/${id}`, patch),
    onError: showApiError,
    onSuccess: recarregar,
  });
  const removerItem = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/v1/leads/${leadId}/produtos/${id}`),
    onError: showApiError,
    onSuccess: recarregar,
  });
  const editarNegocio = useEditLead(pipelineId);
  const [adicionando, setAdicionando] = useState(false);
  const [definindo, setDefinindo] = useState<ItemDoNegocio | null>(null);

  const lista = itens.data?.itens ?? [];
  const total = totalDosItens(lista);

  if (itens.data && !itens.data.disponivel) {
    return <p className="text-sm text-text-muted">{t("Os produtos no negócio ainda não estão ativos nesta instalação.")}</p>;
  }

  return (
    <section className="space-y-2" aria-label={t("Produtos / Serviços")} data-testid="produtos-do-negocio">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <ShoppingCart size={16} aria-hidden /> {t("Produtos / Serviços")}
        </h3>
        {podeEditar && (
          <Button size="sm" onClick={() => setAdicionando(true)}>
            <Plus size={14} className="mr-1" aria-hidden /> {t("Adicionar")}
          </Button>
        )}
      </div>

      {lista.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-text-muted">
          {t("Nenhum produto vinculado.")}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {lista.map((i) => {
            const sub = subtotalDoItem(i);
            return (
              <li key={i.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-testid="item-do-negocio">
                <span className="min-w-0 flex-1 truncate font-medium" title={i.nome}>
                  {i.nome}
                </span>
                <span className="tabular-nums text-text-muted">
                  {i.quantidade.toLocaleString("pt-BR")} ×{" "}
                  {i.preco_unit_cents === null ? t("a definir") : dinheiro(i.preco_unit_cents, moeda)}
                </span>
                {i.desconto_cents > 0 && (
                  <span className="text-xs text-text-muted">
                    − {dinheiro(i.desconto_cents, moeda)}
                  </span>
                )}
                <span className="w-24 text-right font-semibold tabular-nums">{sub === null ? "—" : dinheiro(sub, moeda)}</span>
                {i.tipo_de_preco === "orcamento" && i.preco_unit_cents === null && (
                  <Badge variant="outline" className="border-amber-400 text-amber-700 dark:text-amber-300">
                    {t("sob orçamento")}
                  </Badge>
                )}
                {i.vendido && <Badge className="bg-emerald-600 text-white">{t("vendido")}</Badge>}
                {podeEditar && (
                  <span className="flex gap-1">
                    {i.preco_unit_cents === null ? (
                      <Button size="sm" variant="outline" onClick={() => setDefinindo(i)}>
                        {t("Definir preço")}
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" aria-label={t("Editar produto")} onClick={() => setDefinindo(i)}>
                        <PencilSimple size={14} aria-hidden />
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("Remover produto")}
                      onClick={() => window.confirm(t("Remover este produto do negócio?")) && removerItem.mutate(i.id)}
                    >
                      <Trash size={14} aria-hidden />
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {lista.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            {t("Total")}: <strong className="tabular-nums">{dinheiro(total.totalCents, moeda)}</strong>
            {total.aDefinir > 0 && (
              <span className="ml-1 text-text-muted">
                (+{total.aDefinir} {total.aDefinir === 1 ? t("item a definir") : t("itens a definir")})
              </span>
            )}
          </span>
          {podeEditar && total.totalCents > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={editarNegocio.isPending}
              onClick={() =>
                editarNegocio.mutate(
                  { leadId, patch: { value_cents: total.totalCents } },
                  { onSuccess: () => toast.success(t("Valor do negócio atualizado.")) },
                )
              }
            >
              {t("Usar como valor do negócio")}
            </Button>
          )}
        </div>
      )}

      {adicionando && (
        <AdicionarProduto
          leadId={leadId}
          aberto={adicionando}
          aoFechar={() => setAdicionando(false)}
          aoAdicionar={recarregar}
        />
      )}
      {definindo && (
        <EditarItem
          item={definindo}
          aoFechar={() => setDefinindo(null)}
          aoSalvar={(patch) => editarItem.mutate({ id: definindo.id, patch }, { onSuccess: () => setDefinindo(null) })}
          salvando={editarItem.isPending}
        />
      )}
    </section>
  );
}

function AdicionarProduto({
  leadId,
  aberto,
  aoFechar,
  aoAdicionar,
}: {
  leadId: string;
  aberto: boolean;
  aoFechar: () => void;
  aoAdicionar: () => void;
}) {
  const t = useT();
  const catalogo = useQuery({
    queryKey: ["catalogo-para-negocio"],
    queryFn: async () => (await apiClient.get<{ data: Produto[] }>("/api/v1/products")).data,
  });
  const [produtoId, setProdutoId] = useState("");
  const [qtd, setQtd] = useState("1");
  const [valor, setValor] = useState("");
  const [desconto, setDesconto] = useState("");
  const [vendido, setVendido] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const lista = (Array.isArray(catalogo.data) ? catalogo.data : []).filter((p) => p.ativo !== false);
  const produto = lista.find((p) => p.id === produtoId) ?? null;
  const sobOrcamento = produto?.tipo_de_preco === "orcamento";

  function escolher(id: string) {
    setProdutoId(id);
    const p = lista.find((x) => x.id === id);
    setValor(p && p.tipo_de_preco !== "orcamento" ? centavosParaCampo(p.preco_cents) : "");
  }

  async function vincular() {
    setErro(null);
    const quantidade = Number(qtd.replace(",", "."));
    if (!produtoId || !(quantidade > 0)) return setErro(t("Escolha o produto e a quantidade."));
    const preco = valor.trim() === "" ? null : precoParaCentavos(valor);
    if (valor.trim() !== "" && preco === null) return setErro(t("Valor inválido. Escreva assim: 1.250,00"));
    const desc = desconto.trim() === "" ? 0 : precoParaCentavos(desconto);
    if (desc === null) return setErro(t("Desconto inválido."));
    setSalvando(true);
    try {
      await apiClient.post(`/api/v1/leads/${leadId}/produtos`, {
        product_id: produtoId,
        quantidade,
        ...(preco !== null ? { preco_unit_cents: preco } : {}),
        desconto_cents: desc,
        vendido,
      });
      aoAdicionar();
      aoFechar();
    } catch (e) {
      showApiError(e);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && aoFechar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Vincular produto")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="vp-produto">{t("Produto")} *</Label>
            <select
              id="vp-produto"
              value={produtoId}
              onChange={(e) => escolher(e.target.value)}
              className="h-9 w-full rounded-md border border-border bg-transparent px-3 text-sm"
            >
              <option value="">{catalogo.isLoading ? t("Carregando…") : t("Selecione um produto")}</option>
              {lista.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                  {p.tipo_de_preco === "orcamento" ? ` — ${t("sob orçamento")}` : ""}
                </option>
              ))}
            </select>
            {!catalogo.isLoading && lista.length === 0 && (
              <p className="text-xs text-text-muted">{t("Nenhum produto cadastrado. Cadastre em Produtos.")}</p>
            )}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="vp-qtd">{t("Qtd")}</Label>
              <Input id="vp-qtd" inputMode="decimal" value={qtd} onChange={(e) => setQtd(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vp-valor">{t("Valor unit.")}</Label>
              <Input
                id="vp-valor"
                inputMode="decimal"
                value={valor}
                placeholder={sobOrcamento ? t("a definir") : "0,00"}
                onChange={(e) => setValor(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vp-desc">{t("Desconto")}</Label>
              <Input id="vp-desc" inputMode="decimal" value={desconto} placeholder="0,00" onChange={(e) => setDesconto(e.target.value)} />
            </div>
          </div>
          {sobOrcamento && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              {t("Produto sob orçamento: deixe o valor em branco e preencha depois de enviar o orçamento.")}
            </p>
          )}
          <label className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
            <input type="checkbox" checked={vendido} onChange={(e) => setVendido(e.target.checked)} />
            {t("Produto vendido")}
          </label>
          {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={aoFechar}>
            {t("Cancelar")}
          </Button>
          <Button disabled={!produtoId || salvando} onClick={vincular}>
            {t("Vincular")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditarItem({
  item,
  aoFechar,
  aoSalvar,
  salvando,
}: {
  item: ItemDoNegocio;
  aoFechar: () => void;
  aoSalvar: (patch: Record<string, unknown>) => void;
  salvando: boolean;
}) {
  const t = useT();
  const [qtd, setQtd] = useState(String(item.quantidade).replace(".", ","));
  const [valor, setValor] = useState(centavosParaCampo(item.preco_unit_cents));
  const [desconto, setDesconto] = useState(item.desconto_cents ? centavosParaCampo(item.desconto_cents) : "");
  const [vendido, setVendido] = useState(item.vendido);
  const [erro, setErro] = useState<string | null>(null);

  function salvar() {
    const quantidade = Number(qtd.replace(",", "."));
    if (!(quantidade > 0)) return setErro(t("Quantidade inválida."));
    const preco = valor.trim() === "" ? null : precoParaCentavos(valor);
    if (valor.trim() !== "" && preco === null) return setErro(t("Valor inválido. Escreva assim: 1.250,00"));
    const desc = desconto.trim() === "" ? 0 : precoParaCentavos(desconto);
    if (desc === null) return setErro(t("Desconto inválido."));
    aoSalvar({ quantidade, preco_unit_cents: preco, desconto_cents: desc, vendido });
  }

  return (
    <Dialog open onOpenChange={(v) => !v && aoFechar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{item.nome}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ei-qtd">{t("Qtd")}</Label>
              <Input id="ei-qtd" inputMode="decimal" value={qtd} onChange={(e) => setQtd(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ei-valor">{t("Valor unit.")}</Label>
              <Input id="ei-valor" inputMode="decimal" autoFocus value={valor} placeholder={t("a definir")} onChange={(e) => setValor(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ei-desc">{t("Desconto")}</Label>
              <Input id="ei-desc" inputMode="decimal" value={desconto} placeholder="0,00" onChange={(e) => setDesconto(e.target.value)} />
            </div>
          </div>
          <label className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
            <input type="checkbox" checked={vendido} onChange={(e) => setVendido(e.target.checked)} />
            {t("Produto vendido")}
          </label>
          {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={aoFechar}>
            {t("Cancelar")}
          </Button>
          <Button disabled={salvando} onClick={salvar}>
            {t("Salvar")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
