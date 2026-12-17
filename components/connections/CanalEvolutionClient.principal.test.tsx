import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CanalEvolutionClient } from "./CanalEvolutionClient";

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), del: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: h.get, post: h.post, delete: h.del } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (value: string) => value }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./ChannelAiAccess", () => ({ ChannelAiAccess: () => null }));

let sessoes: Array<Record<string, unknown>> = [];
let assumiveis: Array<Record<string, unknown>> = [];

function sessao(extra: Record<string, unknown> = {}) {
  return { id: "s1", provider: "evolution", status: "WORKING", status_reason: null, display_name: null, phone_number: "5516993127410", is_principal: false, ...extra };
}

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CanalEvolutionClient isConfigured />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sessoes = [sessao()];
  assumiveis = [];
  h.get.mockImplementation(async (url: string) => {
    if (url === "/api/v1/channel-sessions") return { data: sessoes };
    if (url === "/api/v1/channel-sessions/s1/assumir") return { data: { assumiveis } };
    throw new Error(`GET inesperado ${url}`);
  });
  h.post.mockResolvedValue({ data: {} });
});
afterEach(() => cleanup());

it("número do Evolution pode ser marcado como principal", async () => {
  montar();
  const botao = await screen.findByRole("button", { name: /Marcar como principal/ });
  fireEvent.click(botao);
  await waitFor(() =>
    expect(h.post).toHaveBeenCalledWith("/api/v1/channel-sessions/s1/principal", { principal: true }),
  );
});

it("número principal do Evolution mostra o selo e não o botão", async () => {
  sessoes = [sessao({ is_principal: true })];
  montar();
  expect(await screen.findByText("Principal")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Marcar como principal/ })).toBeNull();
});

it("número do Evolution conectado oferece assumir os serviços de um número antigo", async () => {
  assumiveis = [{ id: "velho", phone_number: "5516999990000", label: "5516999990000" }];
  montar();
  expect(await screen.findByRole("button", { name: "Assumir os serviços de 5516999990000" })).toBeTruthy();
});
