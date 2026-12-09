import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ParticipantesDoGrupo, type ParticipantesDoGrupoValor } from "./ParticipantesDoGrupo";

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({ apiClient: { get: (...a: unknown[]) => get(...a) } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

const PRINCIPAL = "00000000-0000-4000-8000-000000000001";
const ANA = "00000000-0000-4000-8000-000000000002";
const BIA = "00000000-0000-4000-8000-000000000003";

function Host({ inicial }: { inicial?: ParticipantesDoGrupoValor }) {
  const [v, setV] = useState<ParticipantesDoGrupoValor>(inicial ?? { contatos: [], usuarios: [] });
  return (
    <ParticipantesDoGrupo
      value={v}
      onChange={setV}
      principalId={PRINCIPAL}
      equipe={[{ id: "u1", nome: "Carlos" }]}
    />
  );
}
function montar(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  get.mockReset();
  get.mockResolvedValue({
    data: {
      contacts: [
        { id: PRINCIPAL, name: "Principal", email: "p@x.com" },
        { id: ANA, name: "Ana", email: "ana@x.com" },
        { id: BIA, name: "Bia", email: null },
      ],
    },
  });
});

describe("ParticipantesDoGrupo", () => {
  it("adiciona contato e mostra chip com nome e e-mail", async () => {
    const user = userEvent.setup();
    montar(<Host />);
    await user.click(screen.getByRole("button", { name: /Contato/ }));
    await user.click(await screen.findByRole("button", { name: "Ana" }));
    const chips = screen.getByTestId("participantes-chips");
    expect(chips).toHaveTextContent("Ana");
    expect(chips).toHaveTextContent("ana@x.com");
    expect(chips).not.toHaveTextContent("sem e-mail");
  });

  it("contato sem e-mail mostra 'sem e-mail — não receberá convite'", async () => {
    const user = userEvent.setup();
    montar(<Host />);
    await user.click(screen.getByRole("button", { name: /Contato/ }));
    await user.click(await screen.findByRole("button", { name: "Bia" }));
    expect(screen.getByText("sem e-mail — não receberá convite")).toBeInTheDocument();
  });

  it("não deixa adicionar o contato principal", async () => {
    const user = userEvent.setup();
    montar(<Host />);
    await user.click(screen.getByRole("button", { name: /Contato/ }));
    await screen.findByRole("button", { name: "Ana" });
    expect(screen.queryByRole("button", { name: "Principal" })).toBeNull();
  });

  it("remove chip no ✕", async () => {
    const user = userEvent.setup();
    montar(<Host inicial={{ contatos: [{ id: ANA, nome: "Ana", email: "ana@x.com" }], usuarios: [] }} />);
    await user.click(screen.getByRole("button", { name: "Remover Ana" }));
    await waitFor(() => expect(screen.queryByTestId("participantes-chips")).toBeNull());
  });

  it("adiciona usuário da equipe", async () => {
    const user = userEvent.setup();
    montar(<Host />);
    await user.click(screen.getByRole("button", { name: /Usuário da equipe/ }));
    await user.click(screen.getByRole("button", { name: "Carlos" }));
    expect(screen.getByTestId("participantes-chips")).toHaveTextContent("Carlos");
  });
});
