import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn().mockResolvedValue({ data: [] }) } }));

import { AbasDoAgente } from "./_abas";

afterEach(cleanup);

describe("AbasDoAgente", () => {
  it("mantém o formulário na primeira aba e abre as avaliações na segunda", async () => {
    render(
      <AbasDoAgente agentId="a1">
        <div>formulário</div>
      </AbasDoAgente>,
    );
    expect(screen.getByText("formulário")).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Avaliações" }));
    fireEvent.click(screen.getByRole("tab", { name: "Avaliações" }));
    expect(await screen.findByText("Nenhuma avaliação neste período.")).toBeTruthy();
  });
});
