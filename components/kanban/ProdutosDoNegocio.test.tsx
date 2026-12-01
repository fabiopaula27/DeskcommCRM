import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ItemDoNegocio } from "@/lib/negocios/produtos-do-negocio";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (k: string) => k }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
const editarNegocio = vi.fn();
vi.mock("@/hooks/kanban/useUpdateLead", () => ({ useEditLead: () => ({ mutate: editarNegocio, isPending: false }) }));

const base: Omit<ItemDoNegocio, "id" | "nome"> = {
  lead_id: "l1",
  product_id: "p",
  tipo_de_preco: "fixo",
  quantidade: 2,
  preco_unit_cents: 45000,
  desconto_cents: 0,
  vendido: false,
  created_at: "2026-12-01",
};
let itens: ItemDoNegocio[] = [];
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: async () => ({ data: { disponivel: true, itens } }), patch: vi.fn(), delete: vi.fn(), post: vi.fn() },
}));

import { ProdutosDoNegocio } from "./ProdutosDoNegocio";

function montar(podeEditar = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ProdutosDoNegocio leadId="l1" pipelineId="f1" moeda="BRL" podeEditar={podeEditar} />
    </QueryClientProvider>,
  );
}

describe("Produtos do negócio", () => {
  it("lista com total, mostra item sob orçamento 'a definir' com o botão Definir preço", async () => {
    itens = [
      { ...base, id: "a", nome: "Vidro temperado 8mm" },
      { ...base, id: "b", nome: "Box de banheiro", tipo_de_preco: "orcamento", quantidade: 1, preco_unit_cents: null },
    ];
    montar();
    expect(await screen.findByText("Vidro temperado 8mm")).toBeTruthy();
    expect(screen.getByText("sob orçamento")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Definir preço" })).toBeTruthy();
    expect(screen.getByText(/item a definir/)).toBeTruthy();
  });

  it("'Usar como valor do negócio' grava o total no negócio (não muda sozinho)", async () => {
    itens = [{ ...base, id: "a", nome: "Vidro" }];
    montar();
    fireEvent.click(await screen.findByRole("button", { name: "Usar como valor do negócio" }));
    expect(editarNegocio).toHaveBeenCalledWith({ leadId: "l1", patch: { value_cents: 90000 } }, expect.anything());
  });

  it("quem só vê não tem Adicionar nem ações", async () => {
    itens = [{ ...base, id: "a", nome: "Vidro" }];
    montar(false);
    await screen.findByText("Vidro");
    expect(screen.queryByRole("button", { name: /Adicionar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remover produto" })).toBeNull();
  });
});
