import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PainelDeSecoes } from "./PainelDeSecoes";

const patch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), patch } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const DO_MODELO = [
  { id: "escopo", titulo: "Escopo", texto: "texto do escopo" },
  { id: "obs", titulo: "OBSERVAÇÕES", texto: "texto das observações do modelo" },
];

beforeEach(() => {
  patch.mockReset();
  patch.mockResolvedValue({ data: {} });
});

describe("PainelDeSecoes", () => {
  it("com secoes nula, clicar OBSERVAÇÕES manda o snapshot e depois a lista com observacoes no fim", async () => {
    const onAlterado = vi.fn();
    render(
      <PainelDeSecoes
        propostaId="p1"
        secoes={null}
        carregarSecoesAtuais={async () => DO_MODELO}
        carregarSecoesDoModelo={async () => DO_MODELO}
        onAlterado={onAlterado}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /OBSERVAÇÕES/ }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls[0]).toEqual(["/api/v1/proposals/p1/documento", { secoes: DO_MODELO }]);
    const final = (patch.mock.calls[1]![1] as { secoes: Array<{ id: string; texto: string }> }).secoes;
    expect(final.map((s) => s.id)).toEqual(["escopo", "obs", "observacoes"]);
    // texto vem da seção do modelo de mesmo título
    expect(final.at(-1)!.texto).toBe("texto das observações do modelo");
    expect(onAlterado).toHaveBeenCalledWith(final);
  });

  it("↑ troca a ordem", async () => {
    const atuais = [
      { id: "a", titulo: "A", texto: "" },
      { id: "b", titulo: "B", texto: "" },
    ];
    render(<PainelDeSecoes propostaId="p1" secoes={atuais} carregarSecoesAtuais={async () => []} carregarSecoesDoModelo={async () => []} onAlterado={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Subir B" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect((patch.mock.calls[0]![1] as { secoes: Array<{ id: string }> }).secoes.map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("item já presente aparece marcado com o botão remover", () => {
    render(
      <PainelDeSecoes
        propostaId="p1"
        secoes={[{ id: "resumo", titulo: "Resumo da proposta", texto: "" }]}
        carregarSecoesAtuais={async () => []} carregarSecoesDoModelo={async () => []}
        onAlterado={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Já no documento")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Remover Resumo da proposta" }).length).toBeGreaterThan(0);
  });

  it("remover e adicionar de novo traz o texto do modelo de volta (secoes já não nula)", async () => {
    const modelo = [{ id: "m1", titulo: "Garantia e suporte", texto: "texto da garantia do modelo" }];
    const { rerender } = render(
      <PainelDeSecoes
        propostaId="p1"
        secoes={[{ id: "garantia", titulo: "Garantia e suporte", texto: "editado" }]}
        carregarSecoesAtuais={async () => []}
        carregarSecoesDoModelo={async () => modelo}
        onAlterado={vi.fn()}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Remover Garantia e suporte" })[0]!);
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect((patch.mock.calls[0]![1] as { secoes: unknown[] }).secoes).toEqual([]);
    rerender(
      <PainelDeSecoes
        propostaId="p1"
        secoes={[]}
        carregarSecoesAtuais={async () => []}
        carregarSecoesDoModelo={async () => modelo}
        onAlterado={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Garantia e suporte/ }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect((patch.mock.calls[1]![1] as { secoes: unknown[] }).secoes).toEqual([
      { id: "garantia", titulo: "Garantia e suporte", texto: "texto da garantia do modelo" },
    ]);
  });

  it("título gravado e comparado é o original, não o traduzido", async () => {
    vi.resetModules();
    vi.doMock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => (chave === "OBSERVAÇÕES" ? "OBSERVACIONES" : chave) }));
    const { PainelDeSecoes: Painel } = await import("./PainelDeSecoes");
    vi.doMock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), patch } }));
    render(
      <Painel
        propostaId="p1"
        secoes={[]}
        carregarSecoesAtuais={async () => []}
        carregarSecoesDoModelo={async () => DO_MODELO}
        onAlterado={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /OBSERVACIONES/ }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect((patch.mock.calls.at(-1)![1] as { secoes: unknown[] }).secoes).toEqual([
      { id: "observacoes", titulo: "OBSERVAÇÕES", texto: "texto das observações do modelo" },
    ]);
    vi.doUnmock("@/hooks/i18n/useT");
  });

  it("Aprovação sem modelo nasce com o texto padrão; com modelo do mesmo título, o do modelo vence", async () => {
    const { unmount } = render(
      <PainelDeSecoes propostaId="p1" secoes={[]} carregarSecoesAtuais={async () => []} carregarSecoesDoModelo={async () => []} onAlterado={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Aprovação/ }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const s1 = (patch.mock.calls[0]![1] as { secoes: Array<{ id: string; texto: string }> }).secoes;
    expect(s1).toHaveLength(1);
    expect(s1[0]!.id).toBe("aprovacao");
    expect(s1[0]!.texto).toContain("Ao aprovar esta proposta");
    unmount();
    patch.mockClear();
    render(
      <PainelDeSecoes
        propostaId="p1"
        secoes={[]}
        carregarSecoesAtuais={async () => []}
        carregarSecoesDoModelo={async () => [{ id: "approval", titulo: "Aprovação", texto: "texto do modelo" }]}
        onAlterado={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Aprovação/ }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect((patch.mock.calls[0]![1] as { secoes: Array<{ texto: string }> }).secoes[0]!.texto).toBe("texto do modelo");
  });

  it("não duplica Aprovação quando a lista já tem a seção antiga approval", async () => {
    render(
      <PainelDeSecoes
        propostaId="p1"
        secoes={[{ id: "approval", titulo: "Aprovação", texto: "antigo" }]}
        carregarSecoesAtuais={async () => []}
        carregarSecoesDoModelo={async () => []}
        onAlterado={vi.fn()}
      />,
    );
    const botoes = screen.queryAllByRole("button", { name: /^Aprovação/ });
    for (const b of botoes) fireEvent.click(b);
    await new Promise((r) => setTimeout(r, 50));
    const chamadas = patch.mock.calls.map((c) => (c[1] as { secoes: Array<{ titulo: string }> }).secoes);
    for (const lista of chamadas) expect(lista.filter((s) => s.titulo === "Aprovação")).toHaveLength(1);
  });
});
