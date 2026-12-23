"use client";

/**
 * Relatório de atendimento. Os filtros aplicados vivem AQUI, num estado só, e
 * descem para as abas e para os slots `chat` e `sugestoes` (Task 6): o chat
 * pergunta com o mesmo período, canal, atendente e fila que a tela mostra.
 */
import { MessageSquare, PanelRightClose, PanelRightOpen, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { diaNoFuso, inicioDoDia, somarDias } from "@/lib/relatorios/periodo";

import { AbaAtendentes } from "./AbaAtendentes";
import { AbaCanais } from "./AbaCanais";
import { AbaVisaoGeral } from "./AbaVisaoGeral";
import { BarraDeFiltros, type CamposDoFiltro, type Preset } from "./BarraDeFiltros";
import type { FiltrosAtendimento, Opcao, VisaoGeral } from "./tipos";
import { useAtendimentoV2 } from "./useAtendimentoV2";

/** O que o chat e as sugestões recebem da página. */
export type ContextoDoRelatorio = { filtros: FiltrosAtendimento; tz: string };

const ABAS = ["visao-geral", "atendentes", "canais"] as const;
type Aba = (typeof ABAS)[number];

export function diasDoPreset(p: Preset, hoje: string): { de: string; ate: string } | null {
  switch (p) {
    case "hoje":
      return { de: hoje, ate: hoje };
    case "ontem":
      return { de: somarDias(hoje, -1), ate: somarDias(hoje, -1) };
    case "7d":
      return { de: somarDias(hoje, -6), ate: hoje };
    case "30d":
      return { de: somarDias(hoje, -29), ate: hoje };
    case "mes":
      return { de: `${hoje.slice(0, 8)}01`, ate: hoje };
    case "personalizado":
      return null;
  }
}

/** Campos (dias no fuso) → filtros da API (instantes; `to` = início do dia seguinte). */
export function filtrosDosCampos(c: CamposDoFiltro, tz: string): FiltrosAtendimento {
  return {
    from: inicioDoDia(c.de, tz).toISOString(),
    to: inicioDoDia(somarDias(c.ate, 1), tz).toISOString(),
    canal: c.canal || undefined,
    user_id: c.user_id || undefined,
    setor_id: c.setor_id || undefined,
  };
}

function rotuloDaAba(a: Aba, t: (s: string) => string) {
  switch (a) {
    case "visao-geral":
      return t("Visão geral");
    case "atendentes":
      return t("Atendentes");
    case "canais":
      return t("Canais");
  }
}

function Rodape({ filtros, tz }: { filtros: FiltrosAtendimento; tz: string }) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const { data } = useAtendimentoV2<{ atual: VisaoGeral }>("visao-geral", filtros);
  const em = data?.meta.atualizado_em;
  const quando = em
    ? new Intl.DateTimeFormat(idioma, { dateStyle: "short", timeStyle: "short", timeZone: tz }).format(new Date(em))
    : "—";
  return (
    <p className="text-xs text-text-subtle">
      {t("Tempos corridos, sem considerar horário comercial.")} {t("Atualizado em")} {quando}
    </p>
  );
}

export function RelatorioDeAtendimentoClient({
  tz,
  atendentes,
  filas,
  chat,
  sugestoes,
  agora,
}: {
  tz: string;
  atendentes: Opcao[];
  filas: Opcao[];
  /** Slot do chat (Task 6). Sem ele, a coluna da direita não aparece. */
  chat?: (ctx: ContextoDoRelatorio) => ReactNode;
  /** Slot do bloco de sugestões (Task 6), abaixo das abas. */
  sugestoes?: (ctx: ContextoDoRelatorio) => ReactNode;
  /** Só para teste: o "agora" que define Hoje. */
  agora?: Date;
}) {
  const t = useT();
  const hoje = useMemo(() => diaNoFuso(agora ?? new Date(), tz), [agora, tz]);
  const [campos, setCampos] = useState<CamposDoFiltro>(() => ({
    preset: "7d",
    ...(diasDoPreset("7d", hoje) as { de: string; ate: string }),
    canal: "",
    user_id: "",
    setor_id: "",
  }));
  const [aplicados, setAplicados] = useState<CamposDoFiltro>(campos);
  const filtros = useMemo(() => filtrosDosCampos(aplicados, tz), [aplicados, tz]);
  const [aba, setAba] = useState<Aba>("visao-geral");
  const [chatAberto, setChatAberto] = useState(true);
  const [chatMovel, setChatMovel] = useState(false);
  const ctx: ContextoDoRelatorio = { filtros, tz };

  function escolherPreset(p: Preset) {
    const dias = diasDoPreset(p, hoje);
    const proximos = { ...campos, preset: p, ...(dias ?? {}) };
    setCampos(proximos);
    // Atalho aplica na hora; "Personalizado" espera o Aplicar.
    if (dias) setAplicados(proximos);
  }

  return (
    <div className="flex flex-col gap-6 md:p-6">
      <header className="flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("Relatório de atendimento")}</h1>
          <p className="text-sm text-text-muted">{t("Quanto a equipe atendeu, em quanto tempo e por qual canal.")}</p>
        </div>
        <BarraDeFiltros
          campos={campos}
          onChange={setCampos}
          onPreset={escolherPreset}
          onAplicar={() => setAplicados(campos)}
          atendentes={atendentes}
          filas={filas}
        />
      </header>

      <div className={`grid gap-6 ${chat && chatAberto ? "lg:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
        <div className="flex min-w-0 flex-col gap-6">
          <Tabs value={aba} onValueChange={(v) => ABAS.includes(v as Aba) && setAba(v as Aba)}>
            <div className="flex items-center justify-between gap-2">
              <TabsList className="flex h-auto flex-wrap justify-start">
                {ABAS.map((a) => (
                  <TabsTrigger
                    key={a}
                    value={a}
                    className="text-text-muted hover:text-text data-[state=active]:bg-accent data-[state=active]:font-semibold data-[state=active]:text-white data-[state=active]:shadow-sm"
                  >
                    {rotuloDaAba(a, t)}
                  </TabsTrigger>
                ))}
              </TabsList>
              {chat && !chatAberto ? (
                <button type="button" onClick={() => setChatAberto(true)} aria-label={t("Abrir o chat")}
                  className="hidden rounded-md border border-border p-2 text-text-muted hover:text-text lg:inline-flex">
                  <PanelRightOpen className="size-4" aria-hidden />
                </button>
              ) : null}
            </div>
            <TabsContent value="visao-geral" className="mt-4">
              <AbaVisaoGeral filtros={filtros} />
            </TabsContent>
            <TabsContent value="atendentes" className="mt-4">
              <AbaAtendentes filtros={filtros} />
            </TabsContent>
            <TabsContent value="canais" className="mt-4">
              <AbaCanais filtros={filtros} />
            </TabsContent>
          </Tabs>
          {sugestoes ? <div data-slot="sugestoes">{sugestoes(ctx)}</div> : null}
          <Rodape filtros={filtros} tz={tz} />
        </div>

        {chat && chatAberto ? (
          <aside data-slot="chat" className="hidden lg:sticky lg:top-4 lg:flex lg:max-h-[calc(100vh-2rem)] lg:flex-col lg:rounded-lg lg:border lg:border-border lg:bg-surface lg:shadow-xs">
            <div className="flex justify-end border-b border-border p-1">
              <button type="button" onClick={() => setChatAberto(false)} aria-label={t("Recolher o chat")}
                className="rounded p-1.5 text-text-muted hover:text-text">
                <PanelRightClose className="size-4" aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1">{chat(ctx)}</div>
          </aside>
        ) : null}
      </div>

      {chat ? (
        <>
          <button type="button" onClick={() => setChatMovel(true)} aria-label={t("Perguntar à IA")}
            className="fixed right-4 bottom-4 z-40 inline-flex size-12 items-center justify-center rounded-full bg-accent text-white shadow-lg lg:hidden">
            <MessageSquare className="size-5" aria-hidden />
          </button>
          {chatMovel ? (
            <div role="dialog" aria-modal="true" aria-label={t("Perguntar à IA")} className="fixed inset-0 z-50 flex flex-col bg-surface lg:hidden">
              <div className="flex justify-end border-b border-border p-2">
                <button type="button" onClick={() => setChatMovel(false)} aria-label={t("Fechar")} className="rounded p-1.5 text-text-muted">
                  <X className="size-5" aria-hidden />
                </button>
              </div>
              <div className="min-h-0 flex-1">{chat(ctx)}</div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
