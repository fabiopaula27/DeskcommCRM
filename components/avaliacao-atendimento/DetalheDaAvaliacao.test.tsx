import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { DetalheDaAvaliacao } from "./DetalheDaAvaliacao";
import { avaliacaoDeTeste } from "./fixture";

afterEach(cleanup);

describe("DetalheDaAvaliacao", () => {
  it("lista evidência com trecho e critério, tempos e recomendações", () => {
    render(<DetalheDaAvaliacao avaliacao={avaliacaoDeTeste()} open onOpenChange={() => {}} />);
    expect(screen.getByText("Já vejo isso")).toBeTruthy();
    expect(screen.getByText("Agilidade · Negativa")).toBeTruthy();
    expect(screen.getByText("2 min")).toBeTruthy();
    expect(screen.getByText("40 min")).toBeTruthy();
    expect(screen.getByText("Responder em até 5 min")).toBeTruthy();
    expect(screen.getByText("Cordial")).toBeTruthy();
    expect(screen.getByText("Demorou")).toBeTruthy();
  });

  it("clicar na evidência rola até a mensagem quando ela existe", () => {
    const alvo = document.createElement("div");
    alvo.setAttribute("data-message-id", "m1");
    alvo.scrollIntoView = vi.fn();
    document.body.appendChild(alvo);
    render(<DetalheDaAvaliacao avaliacao={avaliacaoDeTeste()} open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByText("Já vejo isso"));
    expect(alvo.scrollIntoView).toHaveBeenCalled();
    alvo.remove();
  });

  it("evidência de mensagem ausente não quebra", () => {
    render(<DetalheDaAvaliacao avaliacao={avaliacaoDeTeste()} open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByText("Já vejo isso"));
  });
});
