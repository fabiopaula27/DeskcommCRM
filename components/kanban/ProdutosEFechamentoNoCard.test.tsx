import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (k: string) => k }));
const ganhar = vi.fn();
vi.mock("@/hooks/kanban/useUpdateLead", () => ({ useWinLead: () => ({ mutate: ganhar, isPending: false }) }));
vi.mock("./LoseLeadDialog", () => ({ LoseLeadDialog: ({ open }: { open: boolean }) => (open ? <div>dialogo-perda</div> : null) }));

import { ProdutosEFechamentoNoCard } from "./ProdutosEFechamentoNoCard";

const produtos = [
  { id: "a", nome: "campanha ads", subtotal_cents: 150000 },
  { id: "b", nome: "seo", subtotal_cents: 100000 },
  { id: "c", nome: "box", subtotal_cents: null },
];

describe("produtos e fechamento no card", () => {
  it("mostra cada item com valor, o total em cima e 'a definir'", () => {
    render(<ProdutosEFechamentoNoCard lead={{ id: "l", status: "open", produtos }} pipelineId="p" moeda="BRL" podeDecidir />);
    expect(screen.getByText("campanha ads")).toBeTruthy();
    expect(screen.getByText("a definir")).toBeTruthy();
    expect(screen.getByText(/2\.500,00/)).toBeTruthy();
  });

  it("fechado marca ganho sem abrir o card; descartado abre o motivo", () => {
    const abrirCard = vi.fn();
    render(
      <div onClick={abrirCard}>
        <ProdutosEFechamentoNoCard lead={{ id: "l", status: "open", produtos: [] }} pipelineId="p" moeda="BRL" podeDecidir />
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Negócio fechado/ }));
    expect(ganhar).toHaveBeenCalledWith({ leadId: "l" });
    fireEvent.click(screen.getByRole("button", { name: /Negócio descartado/ }));
    expect(screen.getByText("dialogo-perda")).toBeTruthy();
    expect(abrirCard).not.toHaveBeenCalled();
  });

  it("negócio já ganho ou quem só vê: sem botões", () => {
    render(<ProdutosEFechamentoNoCard lead={{ id: "l", status: "won", produtos }} pipelineId="p" moeda="BRL" podeDecidir />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
