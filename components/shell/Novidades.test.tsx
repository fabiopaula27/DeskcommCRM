import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Novidades } from "./Novidades";

const item = (id: string, titulo: string, o: Record<string, unknown> = {}) => ({
  id,
  tipo: "funcao",
  titulo,
  resumo: `Resumo ${titulo}`,
  itens: ["Primeiro tópico"],
  created_at: "2026-12-10T12:00:00Z",
  lida: false,
  ...o,
});

const fetchMock = vi.fn();

function resposta(data: unknown[], meta: Record<string, unknown> = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data,
      meta: { cursor: null, has_more: false, nao_lidas: { funcao: 2, correcao: 1 }, ...meta },
    }),
  };
}

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Novidades />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Novidades no topo", () => {
  it("o badge soma as não lidas das duas abas", async () => {
    fetchMock.mockResolvedValue(resposta([]));
    montar();
    expect(await screen.findByTestId("novidades-contagem")).toHaveTextContent("3");
  });

  it("badge some quando não há não lidas", async () => {
    fetchMock.mockResolvedValue(resposta([], { nao_lidas: { funcao: 0, correcao: 0 } }));
    montar();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByTestId("novidades-contagem")).toBeNull();
  });

  it("abrir mostra a lista da aba e o detalhe do primeiro", async () => {
    fetchMock.mockResolvedValue(resposta([item("a", "Função A"), item("b", "Função B")]));
    montar();
    await userEvent.click(await screen.findByRole("button", { name: /Novidades/ }));
    expect(await screen.findByText("Resumo Função A")).toBeTruthy();
    expect(screen.getByText("Primeiro tópico")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Função B/ })).toBeTruthy();
    const url = String(fetchMock.mock.calls.find((c) => String(c[0]).includes("tipo=funcao"))?.[0]);
    expect(url).toContain("/api/v1/novidades?");
  });

  it("Marcar tudo como visto envia todas:true e o tipo da aba", async () => {
    fetchMock.mockResolvedValue(resposta([item("a", "Função A")]));
    montar();
    await userEvent.click(await screen.findByRole("button", { name: /Novidades/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Marcar tudo como visto" }));
    await waitFor(() => {
      const post = fetchMock.mock.calls.find((c) => c[1]?.method === "POST");
      expect(post?.[0]).toBe("/api/v1/novidades/vistas");
      expect(JSON.parse(post![1].body)).toEqual({ todas: true, tipo: "funcao" });
    });
  });

  it("Carregar mais passa o cursor", async () => {
    fetchMock.mockImplementation(async (u: string) =>
      String(u).includes("cursor=CUR")
        ? resposta([item("c", "Função C")])
        : resposta([item("a", "Função A")], { cursor: "CUR", has_more: true }),
    );
    montar();
    await userEvent.click(await screen.findByRole("button", { name: /Novidades/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));
    expect(await screen.findByRole("button", { name: /Função C/ })).toBeTruthy();
  });

  it("lista vazia mostra o texto de vazio", async () => {
    fetchMock.mockResolvedValue(resposta([], { nao_lidas: { funcao: 0, correcao: 0 } }));
    montar();
    await userEvent.click(await screen.findByRole("button", { name: /Novidades/ }));
    expect(await screen.findByText("Nenhuma novidade por aqui.")).toBeTruthy();
  });
});
