import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

const get = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));

import { ApiError } from "@/lib/api/types";
import { VerificarAnteriores, mensagemDeErro } from "./VerificarAnteriores";

const URL = "/api/v1/ai/system-agents/ag1/verificar-anteriores";
const OPCOES = [
  { chave: "mover_etapa", rotulo: "Mover de etapa no funil" },
  { chave: "etiquetas", rotulo: "Pôr e tirar etiquetas" },
  { chave: "campos", rotulo: "Preencher campos do lead" },
  { chave: "nota", rotulo: "Escrever nota na linha do tempo" },
  { chave: "produtos", rotulo: "Preencher produtos e serviços" },
];
const previa = (o: Record<string, unknown> = {}) => ({
  data: { total: 12, total_limitado: false, cabem_hoje: 10, limite_diario: 50, ...o },
});

afterEach(cleanup);
beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

function abrir(opcoes = OPCOES) {
  render(<VerificarAnteriores agentId="ag1" canEdit opcoes={opcoes} />);
  fireEvent.click(screen.getByText("Verificar negócios anteriores agora"));
}
const cb = (rotulo: string) => screen.getByLabelText(rotulo) as HTMLInputElement;
const rodar = () => screen.getByRole("button", { name: "Verificar agora" }) as HTMLButtonElement;

describe("VerificarAnteriores", () => {
  it("explica que só negócios abertos dos funis do agente entram", () => {
    render(<VerificarAnteriores agentId="ag1" canEdit opcoes={OPCOES} />);
    expect(screen.getByText(/só negócios abertos/i)).toBeTruthy();
  });

  it("lista só as permissões ligadas, com os padrões de marcação", async () => {
    get.mockResolvedValue(previa());
    abrir();
    expect(screen.getByText("O que o agente pode fazer nessas conversas:")).toBeTruthy();
    expect(cb("Preencher produtos e serviços").checked).toBe(true);
    expect(cb("Pôr e tirar etiquetas").checked).toBe(true);
    expect(cb("Preencher campos do lead").checked).toBe(true);
    expect(cb("Escrever nota na linha do tempo").checked).toBe(true);
    expect(cb("Mover de etapa no funil").checked).toBe(false);
    expect(screen.queryByLabelText("Criar tarefa")).toBeNull();
  });

  it("prévia busca GET com dias e POST envia dias + acoes marcadas", async () => {
    get.mockResolvedValue(previa());
    post.mockResolvedValue({ data: { enfileiradas: 10, ja_na_fila: 2, ha_mais: true, cabem_hoje: 0 } });
    abrir();
    await waitFor(() => expect(screen.getByTestId("previa").textContent).toContain("12 conversas"));
    expect(get).toHaveBeenCalledWith(`${URL}?dias=30`);
    fireEvent.click(cb("Escrever nota na linha do tempo"));
    fireEvent.click(cb("Mover de etapa no funil"));
    await waitFor(() => expect(rodar().disabled).toBe(false));
    const botao = rodar();
    fireEvent.click(botao);
    fireEvent.click(botao);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(URL, {
      dias: 30,
      acoes: ["mover_etapa", "etiquetas", "campos", "produtos"],
    });
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("10"));
  });

  it("nada marcado desabilita o botão", async () => {
    get.mockResolvedValue(previa());
    abrir([{ chave: "nota", rotulo: "Escrever nota na linha do tempo" }]);
    await waitFor(() => expect(rodar().disabled).toBe(false));
    fireEvent.click(cb("Escrever nota na linha do tempo"));
    expect(rodar().disabled).toBe(true);
  });

  it("agente sem funis: total 0, explica e desabilita", async () => {
    get.mockResolvedValue(previa({ total: 0 }));
    abrir();
    await waitFor(() => expect(screen.getByTestId("previa").textContent).toContain("Nenhuma conversa"));
    expect(rodar().disabled).toBe(true);
  });

  it("resposta antiga não sobrescreve a prévia nova", async () => {
    const pend: Array<(v: unknown) => void> = [];
    get.mockImplementation(() => new Promise((r) => pend.push(r)));
    abrir();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("Conversas dos últimos"), { target: { value: "45" } });
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await act(async () => pend[1](previa({ total: 99 })));
    await act(async () => pend[0](previa({ total: 11 })));
    expect(screen.getByTestId("previa").textContent).toContain("99 conversas");
  });

  it("409 desligado mostra mensagem clara", async () => {
    get.mockRejectedValue(new ApiError(409, "state_conflict", { motivo: "desligado" }, "r"));
    abrir();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Ligue o agente/));
  });

  it("traduz erros", () => {
    const t = (s: string) => s;
    expect(mensagemDeErro(new ApiError(409, "state_conflict", { motivo: "agente_de_atendimento" }, "r"), t)).toMatch(
      /agente padrão/,
    );
    expect(mensagemDeErro(new ApiError(429, "rate_limited", undefined, "r"), t)).toMatch(/Espere um minuto/);
    expect(mensagemDeErro(new ApiError(422, "validation_failed", undefined, "r"), t)).toMatch(/7 e 90/);
  });
});
