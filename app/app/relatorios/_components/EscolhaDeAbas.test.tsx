import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

import { EscolhaDeAbas } from "./EscolhaDeAbas";

const ROTULOS = [
  "Atendimento",
  "Templates Oficiais",
  "Leads & Vendas",
  "Metas & Produtos",
  "Funil",
  "Rastreador",
  "Consumo de IA",
];

describe("EscolhaDeAbas", () => {
  it("com null, 'Todas as abas' marcada e as 7 caixas travadas", () => {
    render(<EscolhaDeAbas valor={null} onChange={() => {}} />);
    expect((screen.getByLabelText("Todas as abas") as HTMLInputElement).checked).toBe(true);
    for (const r of ROTULOS) expect((screen.getByLabelText(r) as HTMLInputElement).disabled).toBe(true);
  });

  it("desmarcar 'Todas' chama onChange([])", () => {
    const onChange = vi.fn();
    render(<EscolhaDeAbas valor={null} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("Todas as abas"));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("marcar Leads & Vendas chama onChange(['leads'])", () => {
    const onChange = vi.fn();
    render(<EscolhaDeAbas valor={[]} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("Leads & Vendas"));
    expect(onChange).toHaveBeenCalledWith(["leads"]);
  });

  it("marcar 'Todas' volta a null", () => {
    const onChange = vi.fn();
    render(<EscolhaDeAbas valor={["ia"]} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("Todas as abas"));
    expect(onChange).toHaveBeenCalledWith(null);
  });
});
