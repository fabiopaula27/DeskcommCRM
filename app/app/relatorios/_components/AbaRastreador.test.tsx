import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("recharts", async () => {
  const Falso = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    ResponsiveContainer: Falso, BarChart: Falso, Bar: () => null, CartesianGrid: () => null,
    XAxis: () => null, YAxis: () => null, Tooltip: () => null, Legend: () => null,
  };
});
const useRelatorio = vi.fn();
vi.mock("@/hooks/relatorios/useRelatorio", () => ({ useRelatorio: (...a: unknown[]) => useRelatorio(...a) }));

import { AbaRastreador } from "./AbaRastreador";

const filtros = { from: "2026-11-01T03:00:00.000Z", to: "2026-11-27T03:00:00.000Z" };
const resumo = { leads: 0, cliques: 0, vendas: 0, receita_cents: 0, enviados: 0, pendentes: 0, pulados: 0, recusados: 0, extras: 0, motivos: [] };

function responde(tipos: unknown) {
  useRelatorio.mockReturnValue({
    data: {
      data: {
        disponivel: true, leads: 0, com_rastreio: 0, sem_rastreio: 0, vendas: 0, taxa: 0,
        plataformas: { meta_ads: resumo, google_ads: resumo }, tipos, por_dia: [],
      },
    },
    isLoading: false, isError: false,
  });
}
beforeEach(() => useRelatorio.mockReset());

describe("AbaRastreador: tipos de conversão", () => {
  it("lista os tipos na ordem dada, com a contagem", () => {
    responde({
      meta_ads: [
        { evento: "a", rotulo: "Lead qualificado", total: 8 },
        { evento: "b", rotulo: "Compra", total: 2 },
      ],
      google_ads: [{ evento: "c", rotulo: "Agendamento", total: 5 }],
    });
    render(<AbaRastreador filtros={filtros} moeda="BRL" />);
    const meta = screen.getByTestId("tipos-meta_ads");
    const linhas = within(meta).getAllByRole("listitem");
    expect(linhas.map((l) => l.textContent)).toEqual(["Lead qualificado8", "Compra2"]);
    expect(within(screen.getByTestId("tipos-google_ads")).getByText("Agendamento")).toBeTruthy();
    expect(screen.getAllByText("Enviados por tipo de conversão")).toHaveLength(2);
    const barra = within(meta).getAllByTestId("barra-tipo")[1];
    expect(barra.style.width).toBe("25%");
  });

  it("sem envios mostra o estado vazio", () => {
    responde({ meta_ads: [], google_ads: [] });
    render(<AbaRastreador filtros={filtros} moeda="BRL" />);
    expect(screen.getAllByText("Nenhum envio no período.")).toHaveLength(2);
  });
});

describe("AbaRastreador: pulados", () => {
  it("mostra o cartão Pulados e o motivo em português com a contagem", () => {
    const meta = {
      ...resumo, pulados: 4,
      motivos: [{ motivo: "sem_atribuicao", total: 3 }, { motivo: "anterior_a_configuracao", total: 1 }],
    };
    useRelatorio.mockReturnValue({
      data: {
        data: {
          disponivel: true, leads: 0, com_rastreio: 0, sem_rastreio: 0, vendas: 0, taxa: 0,
          plataformas: { meta_ads: meta, google_ads: resumo }, tipos: { meta_ads: [], google_ads: [] }, por_dia: [],
        },
      },
      isLoading: false, isError: false,
    });
    render(<AbaRastreador filtros={filtros} moeda="BRL" />);
    expect(screen.getAllByText("Pulados")).toHaveLength(2);
    expect(screen.getByText("Sem identificador do anúncio").parentElement?.textContent).toBe("Sem identificador do anúncio3");
    expect(screen.getByText("Antes da regra ser ligada")).toBeTruthy();
  });
});
