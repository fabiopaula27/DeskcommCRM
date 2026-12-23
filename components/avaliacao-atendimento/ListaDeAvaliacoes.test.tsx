import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
const get = vi.fn();
vi.mock("@/lib/api/client", () => ({ apiClient: { get: (...a: unknown[]) => get(...a) } }));

import { ListaDeAvaliacoes } from "./ListaDeAvaliacoes";
import { avaliacaoDeTeste } from "./fixture";

afterEach(() => {
  cleanup();
  get.mockReset();
});

describe("ListaDeAvaliacoes", () => {
  it("lista a linha e abre o detalhe no clique", async () => {
    get.mockResolvedValue({ data: [avaliacaoDeTeste()] });
    render(<ListaDeAvaliacoes systemAgentId="a1" />);
    expect(await screen.findByText("Ana")).toBeTruthy();
    expect(screen.getByText("Carlos")).toBeTruthy();
    expect(get.mock.calls[0][0]).toContain("system_agent_id=a1");
    expect(get.mock.calls[0][0]).toContain("from=");
    fireEvent.click(screen.getByText("Ana"));
    expect(await screen.findByText("Já vejo isso")).toBeTruthy();
  });

  it("trocar o período refaz a consulta", async () => {
    get.mockResolvedValue({ data: [] });
    render(<ListaDeAvaliacoes systemAgentId="a1" />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("90 dias"));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  it("vazio mostra a mensagem", async () => {
    get.mockResolvedValue({ data: [] });
    render(<ListaDeAvaliacoes systemAgentId="a1" />);
    expect(await screen.findByText("Nenhuma avaliação neste período.")).toBeTruthy();
  });
});
