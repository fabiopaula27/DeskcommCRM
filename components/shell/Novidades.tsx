"use client";

/**
 * Novidades do CRM no topo: botão com contador de não lidas e uma janela com
 * duas abas (novas funções / correções). A lista vem de `/api/v1/novidades`
 * (publicada pelo administrador da plataforma); "visto" é por usuário.
 */
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { Megaphone } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { format } from "date-fns";

type Tipo = "funcao" | "correcao";
type Filtro = "todas" | "nao_lidas";

type Novidade = {
  id: string;
  tipo: Tipo;
  titulo: string;
  resumo: string;
  itens: string[];
  created_at: string;
  lida: boolean;
};

type Pagina = {
  data: Novidade[];
  meta: { cursor: string | null; has_more: boolean; nao_lidas: { funcao: number; correcao: number } };
};

async function buscar(tipo: Tipo, filtro: Filtro, cursor: string | null): Promise<Pagina> {
  const qs = new URLSearchParams({ tipo, filtro });
  if (cursor) qs.set("cursor", cursor);
  const res = await fetch(`/api/v1/novidades?${qs.toString()}`, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`novidades_${res.status}`);
  return (await res.json()) as Pagina;
}

export function Novidades() {
  const t = useT();
  const locale = useLocaleDeData();
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [tipo, setTipo] = useState<Tipo>("funcao");
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [escolhida, setEscolhida] = useState<string | null>(null);

  const consulta = useInfiniteQuery({
    queryKey: ["novidades", tipo, filtro],
    queryFn: ({ pageParam }) => buscar(tipo, filtro, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (ultima) => (ultima.meta.has_more ? ultima.meta.cursor : undefined),
    refetchInterval: 60_000,
  });

  const paginas = consulta.data?.pages ?? [];
  const itens = paginas.flatMap((p) => p.data);
  const naoLidas = paginas[0]?.meta.nao_lidas;
  const total = naoLidas ? naoLidas.funcao + naoLidas.correcao : 0;
  const atual = itens.find((i) => i.id === escolhida) ?? itens[0] ?? null;

  const marcar = useMutation({
    mutationFn: async (corpo: { ids: string[] } | { todas: true; tipo: Tipo }) => {
      const res = await fetch("/api/v1/novidades/vistas", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
      });
      if (!res.ok) throw new Error(`novidades_vistas_${res.status}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["novidades"] }),
  });

  const data = (iso: string) => format(new Date(iso), "dd/MM/yyyy", { locale });

  return (
    <Dialog open={aberto} onOpenChange={setAberto}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={t("Novidades")}
          data-testid="novidades-botao"
          className="relative inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:h-9 lg:w-9"
        >
          <Megaphone size={18} aria-hidden />
          {total > 0 ? (
            <span
              data-testid="novidades-contagem"
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-destructive-foreground"
            >
              {total > 99 ? "99+" : total}
            </span>
          ) : null}
        </button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col gap-4">
        <div>
          <DialogTitle>{t("Novidades")}</DialogTitle>
          <DialogDescription className="sr-only">{t("Novas funções")} / {t("Correções")}</DialogDescription>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs
            value={tipo}
            onValueChange={(v) => {
              setTipo(v as Tipo);
              setEscolhida(null);
            }}
          >
            <TabsList>
              <TabsTrigger value="funcao">{t("Novas funções")}</TabsTrigger>
              <TabsTrigger value="correcao">{t("Correções")}</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex items-center gap-2">
            <Button
              variant={filtro === "todas" ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={filtro === "todas"}
              onClick={() => setFiltro("todas")}
            >
              {t("Todas")}
            </Button>
            <Button
              variant={filtro === "nao_lidas" ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={filtro === "nao_lidas"}
              onClick={() => setFiltro("nao_lidas")}
            >
              {t("Não lidas")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={marcar.isPending}
              onClick={() => marcar.mutate({ todas: true, tipo })}
            >
              {t("Marcar tudo como visto")}
            </Button>
          </div>
        </div>

        {consulta.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("Carregando...")}</p>
        ) : itens.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{t("Nenhuma novidade por aqui.")}</p>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden md:grid-cols-[16rem_1fr]">
            <div className="flex max-h-48 min-h-0 flex-col gap-1 overflow-y-auto md:max-h-none">
              {itens.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setEscolhida(n.id)}
                  aria-current={atual?.id === n.id}
                  className={cn(
                    "flex items-start gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted",
                    atual?.id === n.id && "bg-muted",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.lida ? "bg-transparent" : "bg-primary")}
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{n.titulo}</span>
                    <span className="block text-xs text-muted-foreground">{data(n.created_at)}</span>
                  </span>
                </button>
              ))}
              {consulta.hasNextPage ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={consulta.isFetchingNextPage}
                  onClick={() => void consulta.fetchNextPage()}
                >
                  {t("Carregar mais")}
                </Button>
              ) : null}
            </div>

            {atual ? (
              <article className="min-h-0 overflow-y-auto rounded-md border p-4">
                <h3 className="text-base font-semibold">{atual.titulo}</h3>
                <p className="mb-3 text-xs text-muted-foreground">{data(atual.created_at)}</p>
                <p className="text-sm">{atual.resumo}</p>
                {atual.itens.length > 0 ? (
                  <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
                    {atual.itens.map((i, k) => (
                      <li key={k}>{i}</li>
                    ))}
                  </ul>
                ) : null}
                {!atual.lida ? (
                  <Button
                    className="mt-4"
                    size="sm"
                    disabled={marcar.isPending}
                    onClick={() => marcar.mutate({ ids: [atual.id] })}
                  >
                    {t("Marcar como visto")}
                  </Button>
                ) : null}
              </article>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
