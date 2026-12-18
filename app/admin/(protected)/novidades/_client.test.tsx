import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NovidadesClient } from "./_client";

const ITEM = {
  id: "n1",
  tipo: "funcao",
  titulo: "Agenda nova",
  resumo: "A agenda ficou mais rápida",
  itens: ["Mais rápida", "Visão semanal"],
  created_at: "2026-12-18T10:00:00Z",
};

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("NovidadesClient", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lista as novidades vindas da API", async () => {
    fetchMock.mockImplementation(() => json({ data: [ITEM] }));
    render(<NovidadesClient />);
    expect(await screen.findByText("Agenda nova")).toBeInTheDocument();
    expect(screen.getByText("A agenda ficou mais rápida")).toBeInTheDocument();
  });

  it("Publicar faz POST com o corpo do formulário", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST" ? json({ data: ITEM }, 201) : json({ data: [] }),
    );
    render(<NovidadesClient />);
    await screen.findByText("Nova novidade");
    fireEvent.click(screen.getByLabelText("Correção"));
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: "Bug X" } });
    fireEvent.change(screen.getByLabelText("Resumo"), { target: { value: "Resolvido" } });
    fireEvent.change(screen.getByLabelText("Itens (um por linha)"), {
      target: { value: "a\nb" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Publicar" }));
    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, i]) => i?.method === "POST");
      expect(post).toBeTruthy();
      expect(post![0]).toBe("/api/v1/admin/novidades");
      expect(JSON.parse(post![1].body)).toEqual({
        tipo: "correcao",
        titulo: "Bug X",
        resumo: "Resolvido",
        itens: "a\nb",
      });
    });
  });

  it("Apagar pede confirmação antes do DELETE", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "DELETE" ? json({ data: { id: "n1" } }) : json({ data: [ITEM] }),
    );
    render(<NovidadesClient />);
    await screen.findByText("Agenda nova");
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    expect(
      await screen.findByText("Apagar esta novidade? Ela some para todas as empresas."),
    ).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === "DELETE")).toBe(false);
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apagar" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) => u === "/api/v1/admin/novidades/n1" && i?.method === "DELETE",
        ),
      ).toBe(true),
    );
  });
});
