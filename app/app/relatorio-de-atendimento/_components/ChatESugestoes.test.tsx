import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

import { BlocoDeSugestoes } from "./BlocoDeSugestoes";
import { historicoQueCabe, PainelDoChat, ROTA_DAS_CREDENCIAIS } from "./PainelDoChat";

const filtros = { from: "2026-12-01T03:00:00.000Z", to: "2026-12-08T03:00:00.000Z" };
const ctx = { filtros, tz: "America/Sao_Paulo" };

function comQuery(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}
function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
function texto(...partes: string[]) {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of partes) c.enqueue(enc.encode(p));
      c.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("PainelDoChat", () => {
  it("clicar num atalho envia a pergunta com os filtros e mostra a resposta em stream", async () => {
    fetchMock.mockResolvedValue(texto("A Ana ", "respondeu em 2 min."));
    render(<PainelDoChat {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: "Quem respondeu mais rápido?" }));
    expect(await screen.findByText("A Ana respondeu em 2 min.", { selector: "div" })).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/reports/atendimento-v2/chat");
    expect(JSON.parse(init.body as string)).toEqual({
      mensagens: [{ role: "user", content: "Quem respondeu mais rápido?" }],
      filtros,
    });
  });

  it("409 ia_sem_credencial mostra a orientação com link para Credenciais", async () => {
    fetchMock.mockResolvedValue(json(409, { error: { code: "ia_sem_credencial", message: "x" } }));
    render(<PainelDoChat {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: "Onde estamos perdendo tempo?" }));
    expect(await screen.findByText(/Configure uma chave de IA em IA › Credenciais para usar o chat\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Abrir Credenciais" }).getAttribute("href")).toBe(ROTA_DAS_CREDENCIAIS);
  });

  it("402 tokens_esgotados diz que os tokens do plano acabaram, não 'tente de novo'", async () => {
    fetchMock.mockResolvedValue(json(402, { error: { code: "tokens_esgotados", message: "x" } }));
    render(<PainelDoChat {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: "Onde estamos perdendo tempo?" }));
    expect(
      await screen.findByText("Os tokens de IA do seu plano acabaram. Contrate mais em Serviços › Contratar serviços."),
    ).toBeTruthy();
  });

  it("resposta vazia vira 'tente de novo'", async () => {
    fetchMock.mockResolvedValue(texto());
    render(<PainelDoChat {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: "Onde estamos perdendo tempo?" }));
    expect(await screen.findByText("Não consegui responder agora. Tente de novo.")).toBeTruthy();
  });

  it("trocar os filtros mantém o histórico e avisa", async () => {
    fetchMock.mockResolvedValue(texto("ok"));
    const { rerender } = render(<PainelDoChat {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: "Onde estamos perdendo tempo?" }));
    await screen.findByText("ok", { selector: "div" });
    rerender(<PainelDoChat filtros={{ ...filtros, canal: "instagram" }} tz={ctx.tz} />);
    expect(await screen.findByText("Filtros alterados — as próximas respostas usam o novo período.")).toBeTruthy();
    expect(screen.getByText("ok", { selector: "div" })).toBeTruthy();
  });

  it("historicoQueCabe corta cada mensagem em 2000 caracteres", () => {
    const out = historicoQueCabe([
      { role: "user", content: "a" },
      { role: "assistant", content: "b".repeat(3000) },
      { role: "user", content: "c" },
    ]);
    expect(out[1].content.length).toBe(2000);
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("duplo envio no mesmo tick dispara uma requisição só, e o botão fica travado até o fim do stream", async () => {
    let fechar!: () => void;
    const enc = new TextEncoder();
    fetchMock.mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(enc.encode("parcial"));
            fechar = () => c.close();
          },
        }),
        { status: 200 },
      ),
    );
    render(<PainelDoChat {...ctx} />);
    const caixa = screen.getByLabelText("Sua pergunta");
    fireEvent.change(caixa, { target: { value: "oi" } });
    fireEvent.keyDown(caixa, { key: "Enter" });
    fireEvent.keyDown(caixa, { key: "Enter" });
    await screen.findByText("parcial");
    fireEvent.change(caixa, { target: { value: "outra" } });
    expect((screen.getByRole("button", { name: "Enviar" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(caixa, { key: "Enter" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fechar();
    await waitFor(() => expect((screen.getByRole("button", { name: "Enviar" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("falha no meio do stream marca a parcial e a pergunta, e o reenvio não as manda", async () => {
    const enc = new TextEncoder();
    let n = 0;
    fetchMock.mockImplementation(() => {
      n += 1;
      if (n > 1) return Promise.resolve(texto("certo"));
      return Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(enc.encode("meia resp"));
              setTimeout(() => c.error(new Error("caiu")), 0);
            },
          }),
          { status: 200 },
        ),
      );
    });
    render(<PainelDoChat {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: "Onde estamos perdendo tempo?" }));
    expect(await screen.findByText("Não consegui responder agora. Tente de novo.")).toBeTruthy();
    const caixa = screen.getByLabelText("Sua pergunta");
    fireEvent.change(caixa, { target: { value: "de novo" } });
    fireEvent.keyDown(caixa, { key: "Enter" });
    await screen.findByText("certo", { selector: "div" });
    const corpo = JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string);
    expect(corpo.mensagens).toEqual([{ role: "user", content: "de novo" }]);
  });

  it("caractere multibyte partido entre dois pedaços sai inteiro", async () => {
    const bytes = new TextEncoder().encode("ação");
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, 2)); // "a" + 1º byte de "ç"
        c.enqueue(bytes.slice(2));
        c.close();
      },
    });
    fetchMock.mockResolvedValue(new Response(stream, { status: 200 }));
    render(<PainelDoChat {...ctx} />);
    fireEvent.click(screen.getByRole("button", { name: "Onde estamos perdendo tempo?" }));
    expect(await screen.findByText("ação", { selector: "div" })).toBeTruthy();
  });

  it("historicoQueCabe corta pelo começo", () => {
    const ms = Array.from({ length: 25 }, (_, i) => ({ role: "user" as const, content: "x".repeat(1000) + i }));
    const out = historicoQueCabe(ms);
    expect(out.length).toBeLessThanOrEqual(20);
    expect(out.reduce((s, m) => s + m.content.length, 0)).toBeLessThanOrEqual(12_000);
    expect(out.at(-1)).toEqual(ms.at(-1));
  });
});

describe("BlocoDeSugestoes", () => {
  const guardadas = {
    data: {
      id: "s1",
      modelo: "m",
      gerado_em: "2026-12-08T10:00:00Z",
      itens: [
        { titulo: "Fila do Instagram", problema: "Demora", prova: "42 conversas pendentes", acao: "Escalar", prioridade: "alta" },
        { titulo: "Ritmo", problema: "Ok", prova: "3 min de média", acao: "Manter", prioridade: "baixa" },
      ],
    },
  };

  it("renderiza prioridade e prova das sugestões guardadas", async () => {
    fetchMock.mockResolvedValue(json(200, guardadas));
    comQuery(<BlocoDeSugestoes {...ctx} />);
    expect(await screen.findByText("42 conversas pendentes")).toBeTruthy();
    expect(screen.getByText("Prioridade alta").className).toContain("text-error-fg");
    expect(screen.getByText("Prioridade baixa").className).toContain("text-info-fg");
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/v1/reports/atendimento-v2/sugestoes?from=");
  });

  it("'Gerar de novo' chama POST com os filtros", async () => {
    fetchMock.mockImplementation((_u: string, init?: RequestInit) =>
      Promise.resolve(init?.method === "POST" ? json(200, guardadas) : json(200, guardadas)),
    );
    comQuery(<BlocoDeSugestoes {...ctx} />);
    fireEvent.click(await screen.findByRole("button", { name: "Gerar de novo" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => (i as RequestInit)?.method === "POST")).toBe(true));
    const post = fetchMock.mock.calls.find(([, i]) => (i as RequestInit)?.method === "POST")!;
    expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual(filtros);
  });

  it("409 ia_sem_credencial ao gerar mostra a orientação", async () => {
    fetchMock.mockImplementation((_u: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === "POST"
          ? json(409, { error: { code: "ia_sem_credencial", message: "x" } })
          : json(200, { data: null }),
      ),
    );
    comQuery(<BlocoDeSugestoes {...ctx} />);
    fireEvent.click(await screen.findByRole("button", { name: "Gerar sugestões" }));
    expect(await screen.findByText(/Configure uma chave de IA em IA › Credenciais para gerar sugestões\./)).toBeTruthy();
  });
});
