import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const { patchMock } = vi.hoisted(() => ({ patchMock: vi.fn(async () => ({ data: { agent: {} } })) }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { patch: patchMock, get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/app/app/ai/agents/[id]/_components/ModelPicker", () => ({
  ModelPicker: (p: { provider: string; value: string; onChange: (m: string) => void }) => (
    <div data-testid="model-picker" data-provider={p.provider}>
      <label htmlFor="mp">Modelo</label>
      <input id="mp" value={p.value} onChange={(e) => p.onChange(e.target.value)} />
    </div>
  ),
}));

import { PERMISSOES_PADRAO } from "@/lib/agente-do-sistema/config";
import { SystemAgentForm, type SystemAgentRow } from "./_form";

beforeAll(() => {
  // Radix Select no jsdom.
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
});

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
  it("renderiza as 9 permissões com o padrão on/on/on/on/off/off/off/off/off", () => {
    renderizar();
    const switches = screen.getAllByRole("switch", { name: /^Permissão:/ });
    expect(switches).toHaveLength(9);
    expect(switches.map((s) => s.getAttribute("aria-checked"))).toEqual([
      "true", "true", "true", "true", "false", "false", "false", "false", "false",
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

  describe("A inteligência que ele usa", () => {
    const CREDS = [
      { id: "c-ant", label: "Minha Anthropic", provider: "anthropic", api_key_last4: "1111", validated_at: "2026-01-01T00:00:00Z", validation_error: null, is_active: true, created_at: "2026-01-01T00:00:00Z" },
      { id: "c-oai", label: "Minha OpenAI", provider: "openai", api_key_last4: "2222", validated_at: "2026-01-01T00:00:00Z", validation_error: null, is_active: true, created_at: "2026-01-01T00:00:00Z" },
    ];

    it("mostra empresa, modelo e chave; sem escolha abre em Padrão da organização", () => {
      renderizar({ credentials: CREDS });
      expect(screen.getByText("Empresa de inteligência artificial")).toBeTruthy();
      expect(screen.getByRole("combobox", { name: "Empresa de inteligência artificial" }).textContent).toContain(
        "Padrão da organização",
      );
    });

    it("empresa inicial vem do provedor da credencial gravada", () => {
      renderizar({ credentials: CREDS, agent: { ...AGENTE, credential_id: "c-oai", model: "gpt-x" } });
      expect(screen.getByTestId("model-picker").getAttribute("data-provider")).toBe("openai");
      expect(screen.getByText("Chave de acesso")).toBeTruthy();
      expect(screen.getByRole("combobox", { name: "Chave de acesso" }).textContent).toContain("Minha OpenAI");
      expect(screen.queryByText(/Minha Anthropic/)).toBeNull();
    });

    it("empresa inicial vem do prefixo do modelo quando não há credencial", () => {
      renderizar({ credentials: CREDS, agent: { ...AGENTE, model: "anthropic/claude-sonnet-4-6" } });
      expect(screen.getByTestId("model-picker").getAttribute("data-provider")).toBe("anthropic");
    });

    it("Padrão da organização grava credential_id null e model null", async () => {
      renderizar({ credentials: CREDS, agent: { ...AGENTE, credential_id: "c-oai", model: "gpt-x" } });
      const empresa = screen.getByRole("combobox", { name: "Empresa de inteligência artificial" });
      await userEvent.click(empresa);
      await userEvent.click(await screen.findByRole("option", { name: "Padrão da organização" }));
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await waitFor(() => expect(patchMock).toHaveBeenCalled());
      const body = (patchMock.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
      expect(body.credential_id).toBeNull();
      expect(body.model).toBeNull();
    });

    it("trocar a empresa limpa modelo e chave", async () => {
      renderizar({ credentials: CREDS, agent: { ...AGENTE, credential_id: "c-oai", model: "gpt-x" } });
      await userEvent.click(screen.getByRole("combobox", { name: "Empresa de inteligência artificial" }));
      await userEvent.click(await screen.findByRole("option", { name: /Anthropic/ }));
      expect(screen.getByTestId("model-picker").getAttribute("data-provider")).toBe("anthropic");
      expect((screen.getByLabelText("Modelo") as HTMLInputElement).value).toBe("");
      expect(screen.queryByText(/Minha OpenAI/)).toBeNull();
    });

    it("empresa escolhida sem chave: não salva e mostra o erro", async () => {
      renderizar({ credentials: CREDS });
      await userEvent.click(screen.getByRole("combobox", { name: "Empresa de inteligência artificial" }));
      await userEvent.click(await screen.findByRole("option", { name: /Anthropic/ }));
      expect(screen.getByText("Escolha a chave de acesso da empresa de inteligência artificial.")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await new Promise((r) => setTimeout(r, 20));
      expect(patchMock).not.toHaveBeenCalled();
    });

    it("chave salva fora da lista ativa + modelo solto: editar só o resto mantém os dois", async () => {
      renderizar({
        credentials: CREDS,
        agent: { ...AGENTE, credential_id: "c-inativa", model: "gpt-4o" },
      });
      fireEvent.change(screen.getByLabelText("Instruções"), { target: { value: "novo" } });
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await waitFor(() => expect(patchMock).toHaveBeenCalled());
      const body = (patchMock.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
      expect(body.credential_id).toBe("c-inativa");
      expect(body.model).toBe("gpt-4o");
      expect(body.instructions).toBe("novo");
    });
  });
});
