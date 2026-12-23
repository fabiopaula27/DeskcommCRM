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

  it("o ref bloqueia o segundo clique antes de o botão desabilitar", async () => {
    get.mockResolvedValue(previa());
    post.mockReturnValue(new Promise(() => {}));
    await abrir();
    const botao = (await screen.findByRole("button", { name: "Avaliar agora" })) as HTMLButtonElement;
    await waitFor(() => expect(botao.disabled).toBe(false));
    act(() => {
      botao.click();
      botao.click();
    });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("resposta antiga não sobrescreve a prévia nova", async () => {
    const pend: Array<(v: unknown) => void> = [];
    get.mockImplementation(() => new Promise((r) => pend.push(r)));
    await abrir();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("Conversas dos últimos"), { target: { value: "45" } });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await act(async () => pend[1](previa({ total: 99 })));
    await act(async () => pend[0](previa({ total: 11 })));
    expect(screen.getByTestId("previa").textContent).toContain("99 conversas");
    expect(screen.getByTestId("previa").textContent).not.toContain("11 conversas");
  });

  it("mudar os dias limpa a prévia e desabilita confirmar até a nova chegar", async () => {
    get.mockResolvedValueOnce(previa()).mockReturnValue(new Promise(() => {}));
    await abrir();
    const botao = (await screen.findByRole("button", { name: "Avaliar agora" })) as HTMLButtonElement;
    await waitFor(() => expect(botao.disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("Conversas dos últimos"), { target: { value: "45" } });
    expect(botao.disabled).toBe(true);
    expect(screen.getByTestId("previa").textContent).toContain("Contando conversas");
  });

  it("cabem_hoje=0 na primeira carga: confirmar desabilitado e explicação", async () => {
    get.mockResolvedValue(previa({ cabem_hoje: 0 }));
    await abrir();
    await waitFor(() => expect(screen.getByTestId("previa").textContent).toContain("O limite de hoje acabou"));
    expect((screen.getByRole("button", { name: "Avaliar agora" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("não fecha enquanto envia", async () => {
    get.mockResolvedValue(previa());
    post.mockReturnValue(new Promise(() => {}));
    await abrir();
    const botao = (await screen.findByRole("button", { name: "Avaliar agora" })) as HTMLButtonElement;
    await waitFor(() => expect(botao.disabled).toBe(false));
    fireEvent.click(botao);
    const [fechar, xis] = screen.getAllByRole("button", { name: "Fechar" }) as HTMLButtonElement[];
    expect(fechar.disabled).toBe(true);
    fireEvent.click(xis);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.getByText("Avaliar conversas antigas")).toBeTruthy();
  });

  it("erro no POST mostra a mensagem e libera o botão", async () => {
    get.mockResolvedValue(previa());
    post.mockRejectedValue(new ApiError(500, "internal_error", undefined, "r"));
    await abrir();
    const botao = (await screen.findByRole("button", { name: "Avaliar agora" })) as HTMLButtonElement;
    await waitFor(() => expect(botao.disabled).toBe(false));
    fireEvent.click(botao);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/servidor/));
    expect((screen.getByRole("button", { name: "Avaliar agora" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("só repetidas: Nada novo entrou", async () => {
    get.mockResolvedValue(previa());
    post.mockResolvedValue({ data: { enfileiradas: 0, ja_na_fila: 4, ha_mais: false, cabem_hoje: 10 } });
    await abrir();
    const botao = (await screen.findByRole("button", { name: "Avaliar agora" })) as HTMLButtonElement;
    await waitFor(() => expect(botao.disabled).toBe(false));
    fireEvent.click(botao);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Nada novo entrou: 4 já estavam na fila."));
  });

  it("traduz os erros, inclusive 429", () => {
    const t = (s: string) => s;
    expect(mensagemDeErro(new ApiError(429, "rate_limited", undefined, "r"), t)).toMatch(/Espere um minuto/);
    expect(mensagemDeErro(new ApiError(409, "state_conflict", { motivo: "desligado" }, "r"), t)).toMatch(/Ligue o agente/);
    expect(mensagemDeErro(new ApiError(403, "forbidden_role", undefined, "r"), t)).toMatch(/administradores/);
    expect(mensagemDeErro(new ApiError(403, "forbidden", undefined, "r"), t)).toBe("Sem permissão para esta ação.");
    expect(mensagemDeErro(new ApiError(400, "invalid_request", undefined, "r"), t)).toMatch(/Recarregue/);
    expect(mensagemDeErro(new ApiError(422, "validation_failed", undefined, "r"), t)).toMatch(/7 e 90/);
  });
});
