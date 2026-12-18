import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));
const relatorio = vi.fn();
vi.mock("@/hooks/relatorios/useRelatorio", () => ({ useRelatorio: (...a: unknown[]) => relatorio(...a) }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/app/relatorios",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./AbaAtendimento", () => ({ AbaAtendimento: () => <p>conteudo-atendimento</p> }));
vi.mock("./AbaLeadsEVendas", () => ({ AbaLeadsEVendas: () => <p>conteudo-leads</p> }));
vi.mock("./AbaIA", () => ({ AbaIA: () => <p>conteudo-ia</p> }));
vi.mock("./AbaEnvioAgendado", () => ({ AbaEnvioAgendado: () => <p>conteudo-envio</p> }));
vi.mock("./AbaFunil", () => ({ AbaFunil: () => <p>conteudo-funil</p> }));
vi.mock("./AbaMetasEProdutos", () => ({ AbaMetasEProdutos: () => <p>conteudo-metas</p> }));
vi.mock("./AbaTemplates", () => ({ AbaTemplates: () => <p>conteudo-templates</p> }));
vi.mock("./AbaRastreador", () => ({ AbaRastreador: () => <p>conteudo-rastreador</p> }));

import { RelatoriosClient } from "./RelatoriosClient";

const props = {
  periodoInicial: { from: "2026-11-01", to: "2026-11-26" },
  tz: "America/Sao_Paulo",
  moeda: "BRL",
  pessoas: [],
  funis: [],
};

describe("RelatoriosClient", () => {
  it("mostra as 8 abas, com o Rastreador de conversões", () => {
    render(<RelatoriosClient {...props} />);
    for (const nome of [
      "Atendimento",
      "Templates Oficiais",
      "Leads & Vendas",
      "Metas & Produtos",
      "Funil",
      "Rastreador",
      "Consumo de IA",
      "Envio agendado",
    ]) {
      expect(screen.getByRole("tab", { name: nome })).toBeTruthy();
    }
    expect(screen.getByText("conteudo-atendimento")).toBeTruthy();
  });

  it("trocar para Funil mostra o conteúdo do funil", () => {
    render(<RelatoriosClient {...props} />);
    const aba = screen.getByRole("tab", { name: "Funil" });
    fireEvent.mouseDown(aba);
    fireEvent.click(aba);
    expect(screen.getByText("conteudo-funil")).toBeTruthy();
  });

  it("a aba ativa tem texto branco", () => {
    render(<RelatoriosClient {...props} />);
    const aba = screen.getByRole("tab", { name: "Atendimento" });
    expect(aba.className).toContain("data-[state=active]:text-white");
    expect(aba.className).toContain("data-[state=active]:bg-accent");
    expect(aba.className).not.toContain("text-accent-fg");
  });

  it("aba Envio agendado mostra a configuração", () => {
    render(<RelatoriosClient {...props} />);
    const aba = screen.getByRole("tab", { name: "Envio agendado" });
    fireEvent.mouseDown(aba);
    fireEvent.click(aba);
    expect(screen.getByText("conteudo-envio")).toBeTruthy();
  });
});

describe("Baixar PDF por abas", () => {
  const criarUrl = vi.fn(() => "blob:x");
  const revogar = vi.fn();
  let cliques: HTMLAnchorElement[] = [];
  const clickOriginal = HTMLAnchorElement.prototype.click;

  beforeEach(() => {
    toastError.mockReset();
    criarUrl.mockClear();
    relatorio.mockReset();
    relatorio.mockReturnValue({ data: undefined });
    cliques = [];
    Object.assign(URL, { createObjectURL: criarUrl, revokeObjectURL: revogar });
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      cliques.push(this);
    };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    HTMLAnchorElement.prototype.click = clickOriginal;
  });

  function abrirEEscolherLeads() {
    render(<RelatoriosClient {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Baixar PDF" }));
    fireEvent.click(screen.getByLabelText("Todas as abas"));
    fireEvent.click(within(screen.getByRole("dialog")).getByLabelText("Leads & Vendas"));
  }

  it("clicar em Baixar PDF abre a janela; sem aba marcada, Gerar PDF fica desabilitado", () => {
    render(<RelatoriosClient {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Baixar PDF" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Todas as abas"));
    expect((screen.getByRole("button", { name: "Gerar PDF" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("chama a rota com as abas e mostra Gerando… enquanto espera", async () => {
    let resolver: (r: Response) => void = () => {};
    const fetchMock = vi.fn(() => new Promise<Response>((r) => (resolver = r)));
    vi.stubGlobal("fetch", fetchMock);
    abrirEEscolherLeads();
    fireEvent.click(screen.getByRole("button", { name: "Gerar PDF" }));
    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toMatch(/^\/api\/v1\/reports\/pdf\?from=2026-11-01T03.*&to=.*&abas=leads$/);
    expect((fetchMock.mock.calls[0] as unknown[])[1]).toMatchObject({ credentials: "same-origin" });
    const botao = screen.getByRole("button", { name: "Gerando…" }) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
    await act(async () => {
      resolver(new Response("%PDF", { status: 200, headers: { "content-type": "application/pdf" } }));
    });
  });

  it("erro 500: a mensagem vai para o aviso e nada é baixado", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: "internal", message: "Não consegui gerar o PDF agora." } }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    abrirEEscolherLeads();
    fireEvent.click(screen.getByRole("button", { name: "Gerar PDF" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Não consegui gerar o PDF agora."));
    expect(cliques).toHaveLength(0);
    expect(criarUrl).not.toHaveBeenCalled();
  });

  it("200: baixa com o nome do content-disposition", async () => {
    criarUrl.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("%PDF", {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition": 'attachment; filename="Marca_Relatorio_01-11-2026_a_26-11-2026.pdf"',
          },
        }),
      ),
    );
    abrirEEscolherLeads();
    fireEvent.click(screen.getByRole("button", { name: "Gerar PDF" }));
    await waitFor(() => expect(cliques).toHaveLength(1));
    expect(cliques[0]!.download).toBe("Marca_Relatorio_01-11-2026_a_26-11-2026.pdf");
    expect(criarUrl).toHaveBeenCalled();
  });

  it("período sem dados mostra o aviso sem bloquear", () => {
    relatorio.mockImplementation((aba: string) =>
      aba === "atendimento"
        ? { data: { data: { disponivel: true, conversas_resumo: { total: 0 } } } }
        : { data: { data: { disponivel: true, leads_total: 0 } } },
    );
    render(<RelatoriosClient {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Baixar PDF" }));
    expect(screen.getByText("Não há dados neste período; o PDF sairá vazio.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Gerar PDF" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("período vindo da URL", () => {
  it("data inválida na URL não derruba a página", async () => {
    vi.resetModules();
    vi.doMock("next/navigation", () => ({
      useRouter: () => ({ replace: vi.fn() }),
      usePathname: () => "/app/relatorios",
      useSearchParams: () => new URLSearchParams("de=foo&ate=2026-11-01"),
    }));
    const { RelatoriosClient: Cliente } = await import("./RelatoriosClient");
    render(<Cliente {...props} />);
    expect((screen.getByLabelText("De") as HTMLInputElement).value).toBe("2026-11-01");
  });
});
