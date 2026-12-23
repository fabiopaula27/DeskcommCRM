import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
const get = vi.fn();
vi.mock("@/lib/api/client", () => ({ apiClient: { get: (...a: unknown[]) => get(...a) } }));

import { CartaoDaAvaliacao } from "./CartaoDaAvaliacao";
import { avaliacaoDeTeste } from "./fixture";

afterEach(() => {
  cleanup();
  get.mockReset();
});

describe("CartaoDaAvaliacao", () => {
  it("mostra a nota 72 e o rótulo Bom", async () => {
    get.mockResolvedValue({ data: [avaliacaoDeTeste()] });
    render(<CartaoDaAvaliacao conversationId="c1" />);
    expect(await screen.findByText("72")).toBeTruthy();
    expect(screen.getByText("Bom")).toBeTruthy();
    expect(get.mock.calls[0][0]).toContain("conversation_id=c1");
    expect(get.mock.calls[0][0]).toContain("limit=1");
  });

  it("busca por lead_id no lead", async () => {
    get.mockResolvedValue({ data: [avaliacaoDeTeste()] });
    render(<CartaoDaAvaliacao leadId="l1" />);
    await screen.findByText("72");
    expect(get.mock.calls[0][0]).toContain("lead_id=l1");
  });

  it("sem avaliação não renderiza nada", async () => {
    get.mockResolvedValue({ data: [] });
    const { container } = render(<CartaoDaAvaliacao conversationId="c1" />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.innerHTML).toBe("");
  });

  it("falha na leitura não renderiza nada", async () => {
    get.mockRejectedValue(new Error("x"));
    const { container } = render(<CartaoDaAvaliacao conversationId="c1" />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.innerHTML).toBe("");
  });

  it("lista falhas e abre o detalhe com a evidência", async () => {
    get.mockResolvedValue({ data: [avaliacaoDeTeste()] });
    render(<CartaoDaAvaliacao conversationId="c1" />);
    expect(await screen.findByText("Cliente esperou 40 min")).toBeTruthy();
    fireEvent.click(screen.getByText("Ver detalhes"));
    expect(await screen.findByText("Já vejo isso")).toBeTruthy();
    expect(screen.getByText("85%")).toBeTruthy();
  });
});
