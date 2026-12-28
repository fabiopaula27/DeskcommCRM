"use client";

/**
 * Relatório de atendimento. Os filtros aplicados vivem AQUI, num estado só, e
 * descem para as abas e para os slots `chat` e `sugestoes` (Task 6): o chat
 * pergunta com o mesmo período, canal, atendente e fila que a tela mostra.
 */
import { MessageSquare, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { diaNoFuso, inicioDoDia, somarDias } from "@/lib/relatorios/periodo";

import { AbaAtendentes } from "./AbaAtendentes";
import { AbaCanais } from "./AbaCanais";
import { AbaVisaoGeral } from "./AbaVisaoGeral";
import { BarraDeFiltros, type CamposDoFiltro, type Preset } from "./BarraDeFiltros";
import { BlocoDeSugestoes } from "./BlocoDeSugestoes";
import { PainelDoChat } from "./PainelDoChat";
import type { FiltrosAtendimento, Opcao, VisaoGeral } from "./tipos";
import { useAtendimentoV2 } from "./useAtendimentoV2";
import { useTelaLarga } from "./useTelaLarga";

/** O que o chat e as sugestões recebem da página. */
/** Rola ao fim toda lista marcada `data-rolar-ao-fim` dentro do nó do chat. */
export function rolarListasAoFim(no: ParentNode) {
  no.querySelectorAll<HTMLElement>("[data-rolar-ao-fim]").forEach((el) => {
    el.scrollTop = el.scrollHeight;
  });
}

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
  chat = (ctx) => <PainelDoChat {...ctx} />,
  sugestoes = (ctx) => <BlocoDeSugestoes {...ctx} />,
  agora,
}: {
  tz: string;
  atendentes: Opcao[];
  filas: Opcao[];
  /** Slot do chat (Task 6). Sem ele, `PainelDoChat`. */
  chat?: (ctx: ContextoDoRelatorio) => ReactNode;
  /** Slot do bloco de sugestões (Task 6), abaixo das abas. Sem ele, `BlocoDeSugestoes`. */
  sugestoes?: (ctx: ContextoDoRelatorio) => ReactNode;
  /** Só para teste: o "agora" que define Hoje. */
  agora?: Date;
}) {
  const t = useT();
  const [campos, setCampos] = useState<CamposDoFiltro>(() => ({
    preset: "7d",
    ...(diasDoPreset("7d", diaNoFuso(agora ?? new Date(), tz)) as { de: string; ate: string }),
    canal: "",
    user_id: "",
    setor_id: "",
  }));
  const [aplicados, setAplicados] = useState<CamposDoFiltro>(campos);
  const filtros = useMemo(() => filtrosDosCampos(aplicados, tz), [aplicados, tz]);
  const [aba, setAba] = useState<Aba>("visao-geral");
  const [chatAberto, setChatAberto] = useState(true);
  const [chatMovel, setChatMovel] = useState(false);
  const ctx: ContextoDoRelatorio = useMemo(() => ({ filtros, tz }), [filtros, tz]);
  const telaLarga = useTelaLarga();

  // O chat é montado UMA vez, num nó próprio; o nó muda de lugar (coluna da
  // direita ou janela do celular) sem o React desmontar a conversa.
  // Nasce no efeito (só no cliente, depois da hidratação): no servidor e no
  // primeiro render do cliente é null, e os dois HTMLs batem.
  const [noDoChat, setNoDoChat] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const no = document.createElement("div");
    no.className = "h-full";
    // Sincroniza com o DOM (nó externo ao React): é o caso de uso legítimo.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNoDoChat(no);
  }, []);
  const prender = useCallback(
    (alvo: HTMLDivElement | null) => {
      if (alvo && noDoChat && noDoChat.parentNode !== alvo) {
        alvo.appendChild(noDoChat);
        // Mover o nó zera a rolagem, e o Dialog monta o conteúdo num commit
        // em que o painel não re-renderiza: quem move devolve as listas ao fim.
        requestAnimationFrame(() => rolarListasAoFim(noDoChat));
      }
    },
    [noDoChat],
  );

  function escolherPreset(p: Preset) {
    // "Hoje" de agora, não de quando a tela abriu.
    const dias = diasDoPreset(p, diaNoFuso(agora ?? new Date(), tz));
    setCampos((c) => ({ ...c, preset: p, ...(dias ?? {}) }));
    // Atalho troca só o PERÍODO aplicado na hora; canal/atendente/fila
    // editados e não aplicados continuam esperando o Aplicar.
    if (dias) setAplicados((a) => ({ ...a, preset: p, ...dias }));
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
          filtrosAplicados={filtros}
        />
      </header>

      <div className={`grid gap-6 ${telaLarga && chatAberto ? "lg:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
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
              {telaLarga && !chatAberto ? (
                <button type="button" onClick={() => setChatAberto(true)} aria-label={t("Abrir o chat")}
                  className="inline-flex rounded-md border border-border p-2 text-text-muted hover:text-text">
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
          <div data-slot="sugestoes">{sugestoes(ctx)}</div>
          <Rodape filtros={filtros} tz={tz} />
        </div>

        {telaLarga && chatAberto ? (
          <aside data-slot="chat" className="sticky top-4 flex max-h-[calc(100vh-2rem)] flex-col rounded-lg border border-border bg-surface shadow-xs">
            <div className="flex justify-end border-b border-border p-1">
              <button type="button" onClick={() => setChatAberto(false)} aria-label={t("Recolher o chat")}
                className="rounded p-1.5 text-text-muted hover:text-text">
                <PanelRightClose className="size-4" aria-hidden />
              </button>
            </div>
            <div ref={prender} className="min-h-0 flex-1" />
          </aside>
        ) : null}
      </div>

      {!telaLarga ? (
        <>
          <button type="button" onClick={() => setChatMovel(true)} aria-label={t("Perguntar à IA")}
            className="fixed right-4 bottom-4 z-40 inline-flex size-12 items-center justify-center rounded-full bg-accent text-white shadow-lg">
            <MessageSquare className="size-5" aria-hidden />
          </button>
          {/* Dialog do repo: Escape fecha, o foco fica preso e volta ao botão. */}
          <Dialog open={chatMovel} onOpenChange={setChatMovel}>
            <DialogContent className="flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-0 rounded-none p-0 sm:max-w-none">
              <DialogTitle className="border-b border-border p-3 text-base">{t("Perguntar à IA")}</DialogTitle>
              <div ref={prender} data-slot="chat" className="min-h-0 flex-1" />
            </DialogContent>
          </Dialog>
        </>
      ) : null}

      {noDoChat ? createPortal(chat(ctx), noDoChat) : null}
    </div>
  );
}
