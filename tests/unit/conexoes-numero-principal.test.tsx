/**
 * Central de Conexões — número principal e "Assumir os serviços de {número}".
 *
 * Mede pela tela: o selo "Principal" só na conexão que o tem, a ação que chama
 * a rota `principal`, e o bloco de assumir (só em conexão que envia, só com
 * origem arquivada, só depois da confirmação com o texto combinado).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) },
}));

vi.mock("@/hooks/channels/usePacingKnobs", () => ({ usePacingKnobs: () => ({ data: { items: [] } }) }));
vi.mock("@/components/connections/AntiBanSheet", () => ({ AntiBanSheet: () => null }));

const listagem: { data: ChannelSession[] | undefined; isLoading: boolean; isError: boolean; schemaOutdated: boolean } = {
  data: [],
  isLoading: false,
  isError: false,
  schemaOutdated: false,
};
vi.mock("@/hooks/channels/useChannelSessions", async (original) => {
  const real = await original<typeof CanaisModule>();
  return { ...real, useChannelSessions: () => listagem };
});

import { ConnectionsClient } from "@/components/connections/ConnectionsClient";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VELHA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function canal(id: string, over: Partial<ChannelSession> = {}): ChannelSession {
  return {
    id,
    waha_session_name: `org_1111_${id.slice(0, 3)}`,
    display_name: `Número ${id.slice(0, 1).toUpperCase()}`,
    phone_number: "5511999999999",
    status: "WORKING",
    status_reason: null,
    last_health_check_at: null,
    last_status_change_at: null,
    daily_message_limit: 250,
    is_warmup_complete: null,
    created_at: "2026-08-01T00:00:00Z",
    is_principal: false,
    ...over,
  };
}

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

function respostasDeGet(assumiveis: Array<{ id: string; phone_number: string | null; label: string | null }>) {
  getMock.mockImplementation(async (url: string) =>
    url.endsWith("/assumir") ? { data: { assumiveis } } : { data: {} },
  );
}

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  toastSuccess.mockReset();
  toastError.mockReset();
  respostasDeGet([]);
  listagem.data = [canal(A, { is_principal: true }), canal(B)];
  listagem.isLoading = false;
  listagem.isError = false;
  listagem.schemaOutdated = false;
});
afterEach(() => cleanup());

describe("número principal", () => {
  it("só a conexão principal leva o selo, e só a outra oferece marcar", () => {
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    expect(screen.getAllByText("Principal")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /Marcar como principal/ })).toHaveLength(1);
  });

  it("Marcar como principal chama a rota com principal:true", async () => {
    postMock.mockResolvedValue({ data: { id: B, is_principal: true } });
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    fireEvent.click(screen.getByRole("button", { name: /Marcar como principal/ }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(`/api/v1/channel-sessions/${B}/principal`, { principal: true }),
    );
  });

  it("recusa do servidor vira toast com a frase da API", async () => {
    const { ApiError } = await import("@/lib/api/types");
    postMock.mockRejectedValue(new ApiError(409, "canal_arquivado", undefined, "req-1", "Este número está arquivado."));
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    fireEvent.click(screen.getByRole("button", { name: /Marcar como principal/ }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Este número está arquivado."));
  });
});

describe("assumir os serviços", () => {
  it("sem número arquivado, o bloco não aparece", async () => {
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    await waitFor(() => expect(getMock).toHaveBeenCalledWith(`/api/v1/channel-sessions/${A}/assumir`));
    expect(screen.queryByText(/Assumir os serviços de/)).toBeNull();
  });

  it("403 (não admin) não mostra o bloco nem erro", async () => {
    getMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/assumir")) throw new Error("403");
      return { data: {} };
    });
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    await waitFor(() => expect(getMock).toHaveBeenCalledWith(`/api/v1/channel-sessions/${A}/assumir`));
    expect(screen.queryByText(/Assumir os serviços de/)).toBeNull();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("conexão que não está funcionando não consulta nem oferece", () => {
    listagem.data = [canal(A, { status: "STOPPED" })];
    respostasDeGet([{ id: VELHA, phone_number: "5511888887777", label: null }]);
    render(wrap(<ConnectionsClient wahaConfigured={false} />));
    expect(getMock).not.toHaveBeenCalledWith(`/api/v1/channel-sessions/${A}/assumir`);
    expect(screen.queryByText(/Assumir os serviços de/)).toBeNull();
  });

  it("com arquivada: confirma com o texto combinado, chama a rota e avisa", async () => {
    respostasDeGet([{ id: VELHA, phone_number: "5511888887777", label: null }]);
    postMock.mockResolvedValue({ data: { contagens: {} } });
    render(wrap(<ConnectionsClient wahaConfigured={false} />));

    const botoes = await screen.findAllByRole("button", { name: /Assumir os serviços de 5511888887777/ });
    fireEvent.click(botoes[0]);
    expect(postMock).not.toHaveBeenCalled(); // antes de confirmar, nada acontece
    expect(
      await screen.findByText(
        "Os lembretes da agenda, avisos, automações, campanhas, agentes e conversas de 5511888887777 passam a usar este número.",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Assumir" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(`/api/v1/channel-sessions/${A}/assumir`, { de: VELHA }),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Serviços transferidos."));
  });
});
