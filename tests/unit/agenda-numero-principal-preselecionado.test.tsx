/**
 * Aviso de agendamento (onde vazio = não configurado): sem escolha salva, vem a conexão principal.
 * Nunca grava sozinho, e nunca sobrepõe o que já estava salvo.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EstadoDaTelaDoAvisoDeAgendamento } from "@/lib/agenda/tela-do-aviso-de-agendamento";
import { escolhaInicialDoCanal } from "@/lib/channels/principal";

const consulta = vi.fn();
vi.mock("@/hooks/agenda/useAvisoDeAgendamento", () => ({
  useAvisoDeAgendamento: () => consulta(),
  useGruposDaConexao: () => ({ data: undefined, isLoading: false, error: null }),
  useSalvarAvisoDeAgendamento: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTestarAvisoDeAgendamento: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSalvarAvisoAoAtendente: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTestarAvisoAoAtendente: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/contacts/useTelefoneExemplo", () => ({ useTelefoneExemplo: () => "" }));

import { AvisoDeAgendamento } from "@/app/app/agenda/avisos/_components/AvisoDeAgendamento";

const X = "11111111-1111-4111-8111-111111111111";
const P = "22222222-2222-4222-8222-222222222222";

function estado(over: Partial<EstadoDaTelaDoAvisoDeAgendamento> = {}): EstadoDaTelaDoAvisoDeAgendamento {
  return {
    config: null,
    aviso_de_caso: null,
    conexoes: [
      { id: X, nome: "Comum", status: "WORKING", aceitaMensagemLivre: true, isPrincipal: false },
      { id: P, nome: "Matriz", status: "WORKING", aceitaMensagemLivre: true, isPrincipal: true },
    ],
    entregas: [],
    fuso: "America/Sao_Paulo",
    atendente: { enabled: false, template: null },
    ...over,
  };
}

function montar() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <AvisoDeAgendamento />
    </QueryClientProvider>,
  );
}

afterEach(() => cleanup());

describe("escolhaInicialDoCanal", () => {
  const canais = [
    { id: X, isPrincipal: false },
    { id: P, isPrincipal: true },
  ];
  it("sem salvo, devolve a principal", () => expect(escolhaInicialDoCanal("", canais)).toBe(P));
  it("com salvo, respeita o salvo", () => expect(escolhaInicialDoCanal(X, canais)).toBe(X));
  it("sem principal, fica vazio", () => expect(escolhaInicialDoCanal("", [canais[0]])).toBe(""));
});

describe("aviso de agendamento", () => {
  it("sem configuração salva, o seletor vem com a conexão principal", () => {
    consulta.mockReturnValue({ data: estado(), isLoading: false, error: null });
    montar();
    expect(screen.getByRole("combobox", { name: /Conexão que envia os avisos/ }).textContent).toContain("Matriz");
  });

  it("com escolha salva, a principal não a sobrepõe", () => {
    consulta.mockReturnValue({
      data: estado({
        config: {
          usa_numero_do_aviso_de_caso: false,
          channel_session_id: X,
          telefone: "+5531998966398",
          grupo: null,
          ligado: false,
          atualizado_em: "2026-09-18T12:00:00.000Z",
        } as never,
      }),
      isLoading: false,
      error: null,
    });
    montar();
    expect(screen.getByRole("combobox", { name: /Conexão que envia os avisos/ }).textContent).toContain("Comum");
  });
});
