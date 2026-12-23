import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

const get = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));

import { ApiError } from "@/lib/api/types";
import { AvaliarAnteriores, mensagemDeErro } from "./AvaliarAnteriores";

const URL = "/api/v1/ai/system-agents/ag1/avaliar-anteriores";
const previa = (o: Record<string, unknown> = {}) => ({
  data: { total: 40, total_limitado: false, cabem_hoje: 15, limite_diario: 50, ja_avaliadas: 3, ...o },
});

afterEach(cleanup);
beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

async function abrir() {
  render(<AvaliarAnteriores agentId="ag1" canEdit janelaInicial={30} />);
  fireEvent.click(screen.getByText("Avaliar conversas antigas agora"));
}

describe("AvaliarAnteriores", () => {
  it("mostra a prévia com o texto claro", async () => {
    get.mockResolvedValue(previa());
    await abrir();
    await waitFor(() => expect(screen.getByTestId("previa").textContent).toContain("40 conversas; 15 cabem hoje"));
    expect(get).toHaveBeenCalledWith(`${URL}?dias=30`);
  });

  it("mostra 200+ quando a prévia foi limitada", async () => {
    get.mockResolvedValue(previa({ total: 200, total_limitado: true }));
    await abrir();
    await waitFor(() => expect(screen.getByTestId("previa").textContent).toContain("200+ conversas"));
  });

  it("confirmar chama POST e busca a prévia de novo; duplo clique envia uma vez", async () => {
    get.mockResolvedValueOnce(previa()).mockResolvedValue(previa({ total: 25, cabem_hoje: 0 }));
    let solta!: (v: unknown) => void;
    post.mockReturnValue(new Promise((r) => (solta = r)));
    await abrir();
    const botao = await screen.findByRole("button", { name: "Avaliar agora" });
    await waitFor(() => expect((botao as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(botao);
    fireEvent.click(botao);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(URL, { dias: 30 });
    expect((screen.getByRole("button", { name: "Enviando…" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => solta({ data: { enfileiradas: 15, ja_na_fila: 0, ha_mais: true, cabem_hoje: 0 } }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("15"));
    expect(get).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByTestId("previa").textContent).toContain("O limite de hoje acabou"));
  });

  it("período fora de 7–90 avisa e não busca", async () => {
    get.mockResolvedValue(previa());
    await abrir();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("Conversas dos últimos"), { target: { value: "5" } });
    expect(screen.getByText("Use um período entre 7 e 90 dias.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Avaliar agora" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Conversas dos últimos"), { target: { value: "91" } });
    await new Promise((r) => setTimeout(r, 400));
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("traduz os erros, inclusive 429", () => {
    const t = (s: string) => s;
    expect(mensagemDeErro(new ApiError(429, "rate_limited", undefined, "r"), t)).toMatch(/Espere um minuto/);
    expect(mensagemDeErro(new ApiError(409, "state_conflict", { motivo: "desligado" }, "r"), t)).toMatch(/Ligue o agente/);
    expect(mensagemDeErro(new ApiError(403, "forbidden", undefined, "r"), t)).toMatch(/administradores/);
  });
});
