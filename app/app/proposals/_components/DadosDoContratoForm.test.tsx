import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parteVazia, type DadosDoContrato } from "@/lib/propostas/estrutura";

import { DadosDoContratoForm } from "./DadosDoContratoForm";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

function Harness({ inicial }: { inicial: DadosDoContrato }) {
  const [c, setC] = useState(inicial);
  return <DadosDoContratoForm propostaId="p1" contrato={c} onChange={setC} />;
}

const vazio = (): DadosDoContrato => ({ contratante: parteVazia(), contratado: parteVazia(), inicio: null, termino: null });

afterEach(() => vi.unstubAllGlobals());

describe("DadosDoContratoForm", () => {
  it("mostra os campos do representante só no contratante", () => {
    render(<Harness inicial={vazio()} />);
    expect(screen.getByLabelText("Representante — Nome")).toBeInTheDocument();
    expect(screen.getByLabelText("Representante — CPF")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Representante — Nome")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Puxar dados do contato" })).toHaveLength(1);
  });

  it("puxar completa só os vazios: o nome digitado fica", async () => {
    const inicial = vazio();
    inicial.contratante.nome = "Digitado";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ data: { contratante: { ...parteVazia(), nome: "ACME LTDA", documento: "12.345.678/0001-90", cep: "14400-000" } } }),
          { status: 200 },
        ),
      ),
    );
    render(<Harness inicial={inicial} />);
    fireEvent.click(screen.getByRole("button", { name: "Puxar dados do contato" }));
    await waitFor(() => expect(screen.getByLabelText("Contratante — CNPJ/CPF")).toHaveValue("12.345.678/0001-90"));
    expect(screen.getByLabelText("Contratante — CEP")).toHaveValue("14400-000");
    expect(screen.getByLabelText("Contratante — Nome / Razão social")).toHaveValue("Digitado");
    expect(toast.success).toHaveBeenCalledWith("Dados do contato preenchidos nos campos vazios");
  });

  it("422 sem contato mostra a mensagem e nada muda", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { code: "sem_contato", message: "x" } }), { status: 422 })),
    );
    render(<Harness inicial={vazio()} />);
    fireEvent.click(screen.getByRole("button", { name: "Puxar dados do contato" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Esta proposta não tem contato vinculado"));
    expect(screen.getByLabelText("Contratante — CNPJ/CPF")).toHaveValue("");
  });

  it("o que é digitado enquanto a busca corre não se perde", async () => {
    let responder: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (responder = r))));
    render(<Harness inicial={vazio()} />);
    fireEvent.click(screen.getByRole("button", { name: "Puxar dados do contato" }));
    fireEvent.change(screen.getByLabelText("Contratante — Telefone"), { target: { value: "16 1234" } });
    fireEvent.change(screen.getByLabelText("Contratado — CEP"), { target: { value: "99999-000" } });
    responder(
      new Response(JSON.stringify({ data: { contratante: { ...parteVazia(), telefone: "000", cep: "14400-000" } } }), { status: 200 }),
    );
    await waitFor(() => expect(screen.getByLabelText("Contratante — CEP")).toHaveValue("14400-000"));
    expect(screen.getByLabelText("Contratante — Telefone")).toHaveValue("16 1234");
    expect(screen.getByLabelText("Contratado — CEP")).toHaveValue("99999-000");
  });
});
