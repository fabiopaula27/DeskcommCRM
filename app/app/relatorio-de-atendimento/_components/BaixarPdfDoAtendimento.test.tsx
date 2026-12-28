import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { BaixarPdfDoAtendimento } from "./BaixarPdfDoAtendimento";

const FILTROS = { from: "2026-12-01T03:00:00.000Z", to: "2026-12-08T03:00:00.000Z", canal: "whatsapp" as const };

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});

function abrir() {
  render(<BaixarPdfDoAtendimento filtros={FILTROS} />);
  fireEvent.click(screen.getByRole("button", { name: "Baixar PDF" }));
}

describe("BaixarPdfDoAtendimento", () => {
  it("abre a janela com Todas marcada e as 4 abas travadas", () => {
    abrir();
    expect((screen.getByLabelText("Todas as abas") as HTMLInputElement).checked).toBe(true);
    for (const r of ["Visão geral", "Atendentes", "Canais", "Sugestões de melhoria"]) {
      expect((screen.getByLabelText(r) as HTMLInputElement).disabled).toBe(true);
    }
  });

  it("desmarcar tudo desabilita Gerar PDF", () => {
    abrir();
    fireEvent.click(screen.getByLabelText("Todas as abas"));
    expect((screen.getByRole("button", { name: "Gerar PDF" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("gera com abas=todas e os filtros aplicados", async () => {
    fetchMock.mockResolvedValue(
      new Response("pdf", { headers: { "content-disposition": 'attachment; filename="R.pdf"' } }),
    );
    abrir();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Gerar PDF" }));
    });
    const url = new URL(fetchMock.mock.calls[0][0] as string, "http://x");
    expect(url.pathname).toBe("/api/v1/reports/atendimento-v2/pdf");
    expect(url.searchParams.get("abas")).toBe("todas");
    expect(url.searchParams.get("from")).toBe(FILTROS.from);
    expect(url.searchParams.get("to")).toBe(FILTROS.to);
    expect(url.searchParams.get("canal")).toBe("whatsapp");
  });

  it("com uma aba, abas=canais; com duas, na ordem canônica", async () => {
    fetchMock.mockResolvedValue(new Response("pdf"));
    abrir();
    fireEvent.click(screen.getByLabelText("Todas as abas"));
    fireEvent.click(screen.getByLabelText("Canais"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Gerar PDF" }));
    });
    expect(new URL(fetchMock.mock.calls[0][0] as string, "http://x").searchParams.get("abas")).toBe("canais");
    // Sucesso fecha a janela; reabre e a escolha continua.
    fireEvent.click(screen.getByRole("button", { name: "Baixar PDF" }));
    fireEvent.click(screen.getByLabelText("Visão geral"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Gerar PDF" }));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(new URL(fetchMock.mock.calls[1][0] as string, "http://x").searchParams.get("abas")).toBe("visao_geral,canais");
  });

  it("clique duplo gera um download só", async () => {
    let resolver: (r: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise<Response>((res) => (resolver = res)));
    abrir();
    const gerar = screen.getByRole("button", { name: "Gerar PDF" });
    fireEvent.click(gerar);
    fireEvent.click(screen.getByRole("button", { name: "Gerando…" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => resolver(new Response("pdf")));
  });

  it("erro do servidor aparece na janela", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "Falhou feio" } }), { status: 500 }),
    );
    abrir();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Gerar PDF" }));
    });
    expect((await screen.findByRole("alert")).textContent).toContain("Falhou feio");
  });
});
