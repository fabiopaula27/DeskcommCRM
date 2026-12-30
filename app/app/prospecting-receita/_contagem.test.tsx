import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { AtualizarContagem, ContagemDaBusca } from "./_contagem";

const CAMP = "22222222-2222-4222-8222-222222222222";
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ContagemDaBusca", () => {
  it("mostra ≈ em pt-BR quando há contagem", () => {
    render(<ContagemDaBusca search={{ origem: "receita", contagem: { total: 3420, em: "2026-12-30T12:00:00Z" } }} />);
    expect(screen.getByText("≈ 3.420 empresas com esses filtros")).toBeInTheDocument();
  });

  it("pendente recente mostra contando…; vencido volta ao total anterior", () => {
    const contagem = { total: 7, em: "2026-12-30T12:00:00Z", pendente: true, pendente_em: new Date().toISOString() };
    render(<ContagemDaBusca search={{ contagem }} />);
    expect(screen.getByText("contando…")).toBeInTheDocument();
    cleanup();
    render(<ContagemDaBusca search={{ contagem: { ...contagem, pendente_em: "2020-01-01T00:00:00Z" } }} />);
    expect(screen.getByText("≈ 7 empresas com esses filtros")).toBeInTheDocument();
  });

  it("sem contagem (API antiga) não mostra nada", () => {
    const { container } = render(<ContagemDaBusca search={{ origem: "receita" }} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("AtualizarContagem", () => {
  it("chama a rota da campanha e avisa quem lista", async () => {
    api.post.mockResolvedValue({ data: { contagem: { total: 10, em: "x" } } });
    const onAtualizada = vi.fn();
    render(<AtualizarContagem campanhaId={CAMP} onAtualizada={onAtualizada} />);
    fireEvent.click(screen.getByRole("button", { name: "Atualizar contagem" }));
    await waitFor(() => expect(onAtualizada).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith(`/api/v1/prospecting/receita/${CAMP}/contagem`, {}, { timeoutMs: 45_000 });
  });

  it("enquanto espera mostra contando…", () => {
    api.post.mockReturnValue(new Promise(() => {}));
    render(<AtualizarContagem campanhaId={CAMP} onAtualizada={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Atualizar contagem" }));
    expect(screen.getByRole("button", { name: "contando…" })).toBeDisabled();
  });

  it("falha não mostra erro nem trava", async () => {
    api.post.mockRejectedValue(new Error("x"));
    render(<AtualizarContagem campanhaId={CAMP} onAtualizada={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Atualizar contagem" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Atualizar contagem" })).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
