import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { Parcela } from "@/lib/propostas/estrutura";

import { ParcelamentoEditor } from "./ParcelamentoEditor";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

function Harness({ total, inicial = [] }: { total: number; inicial?: Parcela[] }) {
  const [parcelas, setParcelas] = useState<Parcela[]>(inicial);
  return <ParcelamentoEditor totalCents={total} parcelas={parcelas} onChange={setParcelas} />;
}

const normal = (s: string | null) => (s ?? "").replace(/\s/g, " ");

describe("ParcelamentoEditor", () => {
  it("ligar, informar 3 e gerar com total 100000: 3 linhas e soma R$ 1.000,00", () => {
    render(<Harness total={100000} />);
    fireEvent.click(screen.getByRole("switch", { name: "Parcelar" }));
    fireEvent.change(screen.getByLabelText("Quantidade de parcelas"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("1º vencimento"), { target: { value: "2026-01-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Gerar parcelas" }));
    expect(screen.getAllByTestId("linha-parcela")).toHaveLength(3);
    expect(normal(screen.getByText(/Soma das parcelas/).textContent)).toContain("R$ 1.000,00");
    expect(screen.queryByText(/não bate com o total/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Vencimento da parcela 2")).toHaveValue("2026-02-28");
  });

  it("editar uma linha para 1,00 mostra o aviso de diferença, sem bloquear", () => {
    render(<Harness total={100000} />);
    fireEvent.click(screen.getByRole("switch", { name: "Parcelar" }));
    fireEvent.change(screen.getByLabelText("Quantidade de parcelas"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Gerar parcelas" }));
    fireEvent.change(screen.getByLabelText("Valor da parcela 1"), { target: { value: "1.00" } });
    const aviso = screen.getByText(/não bate com o total dos produtos/);
    expect(normal(aviso.textContent)).toMatch(/^A soma das parcelas \(R\$ 667,66\) não bate com o total dos produtos \(R\$ 1\.000,00\)\.$/);
    expect(screen.getByRole("button", { name: "Gerar parcelas" })).toBeEnabled();
  });

  it("desligar o interruptor chama onChange([])", () => {
    const onChange = vi.fn();
    const p: Parcela = { vencimento: "2026-01-10", valor_cents: 100, forma: "pix", observacao: null };
    render(<ParcelamentoEditor totalCents={100} parcelas={[p]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("switch", { name: "Parcelar" }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("quantidade inválida mostra mensagem em vez de lançar", () => {
    render(<Harness total={100000} />);
    fireEvent.click(screen.getByRole("switch", { name: "Parcelar" }));
    fireEvent.change(screen.getByLabelText("Quantidade de parcelas"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Gerar parcelas" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("com total 0, 'Gerar parcelas' fica desabilitado e a dica pede os produtos", () => {
    render(<Harness total={0} />);
    fireEvent.click(screen.getByRole("switch", { name: "Parcelar" }));
    expect(screen.getByRole("button", { name: "Gerar parcelas" })).toBeDisabled();
    expect(screen.getByText("Adicione produtos para parcelar.")).toBeInTheDocument();
  });

  it("com total positivo, sem dica e com o botão habilitado", () => {
    render(<Harness total={100000} />);
    fireEvent.click(screen.getByRole("switch", { name: "Parcelar" }));
    expect(screen.getByRole("button", { name: "Gerar parcelas" })).toBeEnabled();
    expect(screen.queryByText("Adicione produtos para parcelar.")).not.toBeInTheDocument();
  });
});
