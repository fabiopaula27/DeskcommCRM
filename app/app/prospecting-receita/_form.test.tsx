import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { NovaBuscaReceita } from "./_form";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function abrirAba(nome: string) {
  fireEvent.click(screen.getByRole("tab", { name: nome }));
}

function renderizar() {
  return render(<NovaBuscaReceita configurado onConfigurar={vi.fn()} onCriada={vi.fn()} />);
}

describe("Nova busca na Receita", () => {
  it("aba Informações não tem campo de webhook", () => {
    renderizar();
    expect(screen.getByLabelText("Nome da busca")).toBeInTheDocument();
    expect(screen.queryByLabelText(/webhook/i)).toBeNull();
    expect(screen.queryByText(/webhook/i)).toBeNull();
  });

  it("os filtros capital social, idade e score não aparecem", () => {
    renderizar();
    abrirAba("Filtros");
    expect(screen.getByLabelText("Estados (UF)")).toBeInTheDocument();
    expect(screen.queryByText(/capital social/i)).toBeNull();
    expect(screen.queryByText(/\bidade/i)).toBeNull();
    expect(screen.queryByText(/score/i)).toBeNull();
  });

  it("Salvar fica desabilitado sem nome ou sem CNAE/UF", () => {
    renderizar();
    const salvar = () => screen.getByRole("button", { name: "Salvar busca" });
    expect(salvar()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Nome da busca"), { target: { value: "Padarias SP" } });
    expect(salvar()).toBeDisabled();

    abrirAba("Filtros");
    fireEvent.change(screen.getByLabelText("CNAEs"), { target: { value: "1091102" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar CNAE" }));
    expect(salvar()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Estados (UF)"), { target: { value: "SP" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar UF" }));
    expect(salvar()).toBeEnabled();

    abrirAba("Informações");
    fireEvent.change(screen.getByLabelText("Nome da busca"), { target: { value: "" } });
    expect(salvar()).toBeDisabled();
  });

  it("estimativa = limite diário × dias marcados × semanas", () => {
    renderizar();
    abrirAba("Agendamento");
    fireEvent.change(screen.getByLabelText("Limite diário de empresas"), {
      target: { value: "50" },
    });
    fireEvent.change(screen.getByLabelText("Duração (semanas)"), { target: { value: "2" } });
    // Padrão: segunda a sexta (5 dias).
    expect(screen.getByText("~500 empresas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Sáb" }));
    expect(screen.getByText("~600 empresas")).toBeInTheDocument();
  });

  it("sem integração mostra Configurar integração e esconde o formulário", () => {
    const onConfigurar = vi.fn();
    render(<NovaBuscaReceita configurado={false} onConfigurar={onConfigurar} onCriada={vi.fn()} />);
    expect(screen.queryByLabelText("Nome da busca")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Configurar integração" }));
    expect(onConfigurar).toHaveBeenCalled();
  });
});
