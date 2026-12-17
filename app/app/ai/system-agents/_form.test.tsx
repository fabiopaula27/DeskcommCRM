import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { patchMock } = vi.hoisted(() => ({ patchMock: vi.fn(async () => ({ data: { agent: {} } })) }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { patch: patchMock, get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { PERMISSOES_PADRAO } from "@/lib/agente-do-sistema/config";
import { SystemAgentForm, type SystemAgentRow } from "./_form";

afterEach(() => {
  cleanup();
  patchMock.mockClear();
});

const AGENTE: SystemAgentRow = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Organizador",
  enabled: true,
  instructions: "",
  credential_id: null,
  model: null,
  pipeline_ids: ["p1"],
  permissions: { ...PERMISSOES_PADRAO },
  read_media: true,
  daily_run_limit: 500,
};

function renderizar(over: Partial<React.ComponentProps<typeof SystemAgentForm>> = {}) {
  return render(
    <SystemAgentForm
      agent={AGENTE}
      pipelines={[
        { id: "p1", name: "Vendas" },
        { id: "p2", name: "Pós-venda" },
      ]}
      credentials={[]}
      otherAgents={[]}
      limiteAtingidoHoje={false}
      canEdit
      {...over}
    />,
  );
}

describe("SystemAgentForm", () => {
  it("renderiza as 8 permissões com o padrão on/on/on/on/off/off/off/off", () => {
    renderizar();
    const switches = screen.getAllByRole("switch", { name: /^Permissão:/ });
    expect(switches).toHaveLength(8);
    expect(switches.map((s) => s.getAttribute("aria-checked"))).toEqual([
      "true", "true", "true", "true", "false", "false", "false", "false",
    ]);
    expect(screen.getByText("Este agente nunca envia mensagens ao cliente.")).toBeTruthy();
  });

  it("o limite mostra 500 e salva 800 por PATCH", async () => {
    renderizar();
    const limite = screen.getByLabelText("Limite diário de execuções") as HTMLInputElement;
    expect(limite.value).toBe("500");
    fireEvent.change(limite, { target: { value: "800" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    const [url, body] = patchMock.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(url).toBe(`/api/v1/ai/system-agents/${AGENTE.id}`);
    expect(body.daily_run_limit).toBe(800);
  });

  it("mostra o aviso de limite quando atingido hoje", () => {
    renderizar({ limiteAtingidoHoje: true });
    expect(screen.getByText("Limite diário atingido — volta amanhã")).toBeTruthy();
  });

  it("não mostra o aviso de limite quando não atingido", () => {
    renderizar();
    expect(screen.queryByText("Limite diário atingido — volta amanhã")).toBeNull();
  });

  it("avisa quando outro agente cobre o mesmo funil", () => {
    renderizar({ otherAgents: [{ id: "x", name: "Outro", pipeline_ids: ["p1"] }] });
    expect(screen.getByText(/Outro agente do sistema também cobre/)).toBeTruthy();
  });
});
