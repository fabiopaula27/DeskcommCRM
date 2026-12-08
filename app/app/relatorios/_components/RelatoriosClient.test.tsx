import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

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

  it("botão PDF baixa o arquivo gerado no servidor para o período", () => {
    render(<RelatoriosClient {...props} />);
    const link = screen.getByRole("link", { name: "Baixar PDF" }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toMatch(/^\/api\/v1\/reports\/pdf\?from=2026-11-01T03/);
  });

  it("aba Envio agendado mostra a configuração", () => {
    render(<RelatoriosClient {...props} />);
    const aba = screen.getByRole("tab", { name: "Envio agendado" });
    fireEvent.mouseDown(aba);
    fireEvent.click(aba);
    expect(screen.getByText("conteudo-envio")).toBeTruthy();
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
