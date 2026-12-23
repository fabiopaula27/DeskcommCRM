"use client";

/**
 * Chat de IA, só de leitura, sobre o relatório de atendimento.
 *
 * Contrato da rota (Task 3): POST /api/v1/reports/atendimento-v2/chat com
 * `{ mensagens, filtros }`; sucesso é STREAM DE TEXTO PURO, lido aqui com
 * `getReader()` e renderizado aos pedaços. Resposta vazia = falha.
 *
 * O painel é montado uma vez e o nó DOM muda de lugar (coluna ↔ diálogo), o
 * que zera rolagem e foco: histórico e rascunho ficam em estado React, e a
 * rolagem volta ao fim sempre que o nó é (re)conectado.
 */
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useT } from "@/hooks/i18n/useT";

import type { ContextoDoRelatorio } from "./RelatorioDeAtendimentoClient";

type Mensagem = { role: "user" | "assistant"; content: string; falhou?: boolean };
type Erro = "sem_credencial" | "limite" | "invalido" | "proibido" | "falha";

const MAX_MENSAGENS = 20;
const MAX_HISTORICO = 12_000;
export const MAX_POR_MENSAGEM = 2000;
export const ROTA_DO_CHAT = "/api/v1/reports/atendimento-v2/chat";
export const ROTA_DAS_CREDENCIAIS = "/app/ai/credentials";

/** Corta o histórico pelo começo até caber nos limites da rota. */
export function historicoQueCabe(ms: { role: "user" | "assistant"; content: string }[]) {
  const out = ms.slice(-MAX_MENSAGENS);
  while (out.length > 1 && out.reduce((s, m) => s + m.content.length, 0) > MAX_HISTORICO) out.shift();
  // A rota exige começar coerente; um assistente órfão no topo é inofensivo, mas
  // a última TEM de ser do usuário — garantido por quem chama.
  return out;
}

export function PainelDoChat({ filtros }: ContextoDoRelatorio) {
  const t = useT();
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [rascunho, setRascunho] = useState("");
  const [pensando, setPensando] = useState(false);
  const [erro, setErro] = useState<Erro | null>(null);
  // Filtros com que a última pergunta foi feita: o aviso é DERIVADO, não efeito.
  const [filtrosDaPergunta, setFiltrosDaPergunta] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const listaRef = useRef<HTMLDivElement | null>(null);
  const chaveDosFiltros = JSON.stringify(filtros);
  const filtrosMudaram = filtrosDaPergunta !== null && filtrosDaPergunta !== chaveDosFiltros;

  useEffect(() => () => abortRef.current?.abort(), []);

  const rolarAoFim = useCallback(() => {
    const el = listaRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  useLayoutEffect(rolarAoFim, [mensagens, pensando, rolarAoFim]);

  // O nó muda de pai (coluna ↔ diálogo): ao reconectar, volta ao fim.
  const prenderLista = useCallback((el: HTMLDivElement | null) => {
    listaRef.current = el;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    if (typeof MutationObserver === "undefined") return;
    let conectado = el.isConnected;
    const obs = new MutationObserver(() => {
      if (el.isConnected && !conectado) el.scrollTop = el.scrollHeight;
      conectado = el.isConnected;
    });
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);

  async function enviar(texto: string) {
    const pergunta = texto.trim().slice(0, MAX_POR_MENSAGEM);
    if (!pergunta || pensando) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const historico = [...mensagens.filter((m) => !m.falhou), { role: "user" as const, content: pergunta }];
    setMensagens((ms) => [...ms, { role: "user", content: pergunta }]);
    setRascunho("");
    setErro(null);
    setFiltrosDaPergunta(chaveDosFiltros);
    setPensando(true);
    try {
      const res = await fetch(ROTA_DO_CHAT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          mensagens: historicoQueCabe(historico.map(({ role, content }) => ({ role, content }))),
          filtros,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        let code = "";
        try {
          code = ((await res.json()) as { error?: { code?: string } }).error?.code ?? "";
        } catch {
          /* corpo não-JSON */
        }
        setErro(
          res.status === 409 && code === "ia_sem_credencial" ? "sem_credencial"
          : res.status === 429 ? "limite"
          : res.status === 400 ? "invalido"
          : res.status === 403 ? "proibido"
          : "falha",
        );
        return;
      }
      const leitor = res.body?.getReader();
      if (!leitor) {
        setErro("falha");
        return;
      }
      const dec = new TextDecoder();
      let resposta = "";
      setMensagens((ms) => [...ms, { role: "assistant", content: "" }]);
      for (;;) {
        const { done, value } = await leitor.read();
        if (done) break;
        resposta += dec.decode(value, { stream: true });
        const parcial = resposta;
        setPensando(false);
        setMensagens((ms) => [...ms.slice(0, -1), { role: "assistant", content: parcial }]);
      }
      resposta += dec.decode();
      if (!resposta.trim()) {
        setMensagens((ms) => ms.slice(0, -1));
        setErro("falha");
      }
    } catch {
      if (ctrl.signal.aborted) return;
      setErro("falha");
    } finally {
      if (abortRef.current === ctrl) {
        abortRef.current = null;
        setPensando(false);
      }
    }
  }

  const atalhos = [
    t("Quem respondeu mais rápido?"),
    t("Qual canal tem mais conversas pendentes?"),
    t("Como foi esta semana comparada com a anterior?"),
    t("Onde estamos perdendo tempo?"),
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={prenderLista} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        {mensagens.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm text-text-muted">
              {t("Pergunte sobre os números deste período. A IA só lê o relatório; não vê o texto das conversas.")}
            </p>
            <ul className="flex flex-wrap gap-2">
              {atalhos.map((a) => (
                <li key={a}>
                  <button
                    type="button"
                    onClick={() => void enviar(a)}
                    disabled={pensando}
                    className="rounded-md border border-border px-2.5 py-1.5 text-left text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    {a}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          mensagens.map((m, i) => (
            <div
              key={i}
              className={
                m.role === "user"
                  ? "ml-6 rounded-lg bg-accent px-3 py-2 text-sm"
                  : "mr-2 whitespace-pre-wrap text-sm leading-relaxed"
              }
            >
              {m.content}
            </div>
          ))
        )}
        {pensando ? (
          <p role="status" className="animate-pulse text-xs text-text-muted motion-reduce:animate-none">
            {t("Pensando…")}
          </p>
        ) : null}
        {erro ? <AvisoDeErro erro={erro} /> : null}
        {filtrosMudaram ? (
          <p className="text-xs text-text-muted">{t("Filtros alterados — as próximas respostas usam o novo período.")}</p>
        ) : null}
      </div>
      <form
        className="flex gap-2 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void enviar(rascunho);
        }}
      >
        <label className="sr-only" htmlFor="pergunta-relatorio">{t("Sua pergunta")}</label>
        <textarea
          id="pergunta-relatorio"
          value={rascunho}
          onChange={(e) => setRascunho(e.target.value.slice(0, MAX_POR_MENSAGEM))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void enviar(rascunho);
            }
          }}
          rows={2}
          maxLength={MAX_POR_MENSAGEM}
          placeholder={t("Pergunte sobre o atendimento…")}
          className="min-h-0 flex-1 resize-none rounded-md border border-border bg-surface px-2.5 py-1.5 text-sm"
        />
        <button
          type="submit"
          disabled={pensando || !rascunho.trim()}
          className="self-end rounded-md bg-accent px-3 py-1.5 text-sm font-medium disabled:opacity-50"
        >
          {t("Enviar")}
        </button>
      </form>
    </div>
  );
}

function AvisoDeErro({ erro }: { erro: Erro }) {
  const t = useT();
  if (erro === "sem_credencial") {
    return (
      <p role="alert" className="rounded-md border border-warning bg-warning-bg px-3 py-2 text-sm text-warning-fg">
        {t("Configure uma chave de IA em IA › Credenciais para usar o chat.")}{" "}
        <Link href={ROTA_DAS_CREDENCIAIS} className="font-medium underline">{t("Abrir Credenciais")}</Link>
      </p>
    );
  }
  const texto =
    erro === "limite" ? t("Muitas perguntas seguidas. Espere um minuto e tente de novo.")
    : erro === "invalido" ? t("A conversa ficou longa demais ou o período é inválido. Ajuste e tente de novo.")
    : erro === "proibido" ? t("Seu papel não permite usar o chat deste relatório.")
    : t("Não consegui responder agora. Tente de novo.");
  return (
    <p role="alert" className="rounded-md border border-error bg-error-bg px-3 py-2 text-sm text-error-fg">
      {texto}
    </p>
  );
}
