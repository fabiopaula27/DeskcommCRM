import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("recharts", async () => {
  const React = await import("react");
  const Falso = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    ResponsiveContainer: Falso, AreaChart: Falso, Area: () => null, LineChart: Falso, Line: () => null,
    ComposedChart: Falso, Bar: () => null, CartesianGrid: () => null, XAxis: () => null, YAxis: () => null,
    Tooltip: () => null, Legend: () => null, PieChart: Falso, Pie: Falso, Cell: () => null,
  };
});
const useAtendimentoV2 = vi.fn();
vi.mock("./useAtendimentoV2", () => ({ useAtendimentoV2: (...a: unknown[]) => useAtendimentoV2(...a) }));

import { NAV_CATALOG } from "@/lib/navigation/catalogo";

import { AbaAtendentes } from "./AbaAtendentes";
import { AbaVisaoGeral } from "./AbaVisaoGeral";
import { Estrelas, meiaEstrela } from "./Estrelas";
import { HREF_AGENTES_DO_SISTEMA } from "./QualidadeDoAtendimento";

const filtros = { from: "2026-12-01T03:00:00.000Z", to: "2026-12-08T03:00:00.000Z" };
function responde(data: unknown) {
  useAtendimentoV2.mockReturnValue({ data: { data, meta: {} }, isLoading: false, isError: false });
}
beforeEach(() => useAtendimentoV2.mockReset());

const visao = (extra: Record<string, unknown> = {}) => ({
  conversas_unicas: 1, recebidas: 1, concluidas: 1, pendentes_agora: 0, taxa_conclusao: 1, transferencias: 0,
  taxa_transferencia: 0, primeira_resposta_media_s: 60, primeira_resposta_mediana_s: 60,
  por_dia: [], por_canal: [], por_hora: [], ...extra,
});

describe("Estrelas", () => {
  it("arredonda para meia estrela e diz o valor com vírgula", () => {
    expect(meiaEstrela(4.3)).toBe(4.5);
    expect(meiaEstrela(7)).toBe(5);
    render(<Estrelas valor={4.5} />);
    const el = screen.getByRole("img", { name: "4,5 de 5 estrelas" });
    // A 5ª estrela está recortada pela metade.
    const recortes = el.querySelectorAll<HTMLElement>("span[style]");
    expect(recortes).toHaveLength(5);
    expect(recortes[4].style.width).toBe("50%");
  });
});

describe("Qualidade do atendimento", () => {
  it("sem agente ativo, mostra o aviso com link (mesmo havendo avaliação)", () => {
    responde({ atual: visao({ avaliacao: { nota_media: 80, estrelas: 4, avaliadas: 2 } }), anterior: null, agente_atendimento_ativo: false });
    render(<AbaVisaoGeral filtros={filtros} />);
    const aviso = screen.getByTestId("qualidade-sem-agente");
    expect(within(aviso).getByRole("link").getAttribute("href")).toBe(HREF_AGENTES_DO_SISTEMA);
    expect(NAV_CATALOG.some((n) => n.href === HREF_AGENTES_DO_SISTEMA)).toBe(true);
    expect(screen.queryByRole("img", { name: /estrelas/ })).toBeNull();
  });

  it("agente ativo e banco antigo (sem avaliacao) = ainda sem avaliações", () => {
    responde({ atual: visao(), anterior: null, agente_atendimento_ativo: true });
    render(<AbaVisaoGeral filtros={filtros} />);
    expect(screen.getByText("Ainda sem avaliações neste período")).toBeTruthy();
  });

  it("resposta sem agente_atendimento_ativo vale como sem agente", () => {
    responde({ atual: visao(), anterior: null });
    render(<AbaVisaoGeral filtros={filtros} />);
    expect(screen.getByTestId("qualidade-sem-agente")).toBeTruthy();
  });

  it("mostra estrelas, nº avaliadas e a variação", () => {
    responde({
      atual: visao({ avaliacao: { nota_media: 90, estrelas: 4.5, avaliadas: 3 } }),
      anterior: visao({ avaliacao: { nota_media: 80, estrelas: 4, avaliadas: 5 } }),
      agente_atendimento_ativo: true,
    });
    render(<AbaVisaoGeral filtros={filtros} />);
    expect(screen.getByRole("img", { name: "4,5 de 5 estrelas" })).toBeTruthy();
    expect(screen.getByText("3 conversas avaliadas")).toBeTruthy();
    const v = screen.getByTestId("variacao-qualidade").querySelector("[data-sentido]");
    expect(v?.getAttribute("data-sentido")).toBe("melhora");
  });
});

describe("Atendentes: celular e estrelas", () => {
  const linha = (user_id: string | null, nome: string | null, concluidos: number, extra: Record<string, unknown> = {}) => ({
    user_id, nome, recebidos: 0, assumidos: 0, participacoes: 0, concluidos, pendentes: 0,
    transferencias_feitas: 0, transferencias_recebidas: 0, mensagens_humanas: 0,
    primeira_resposta_media_s: null, primeira_resposta_mediana_s: null, nota_media_avaliacao: null, ...extra,
  });

  it("celular fica no fim nos dois sentidos, com rótulo e estrelas na equipe", () => {
    responde([
      linha(null, null, 99, { origem: "celular", estrelas: null }),
      linha("a", "Ana", 2, { origem: "equipe", estrelas: 3.5 }),
      linha("b", "Bia", 9, { origem: "equipe", estrelas: null }),
    ]);
    render(<AbaAtendentes filtros={filtros} />);
    const nomes = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);
    expect(nomes()).toEqual(["Bia", "Ana", "Celular (sem atendente)"]);
    fireEvent.click(screen.getByRole("button", { name: /Concluídos/ }));
    expect(nomes()).toEqual(["Ana", "Bia", "Celular (sem atendente)"]);
    expect(screen.getByRole("img", { name: "3,5 de 5 estrelas" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "O que é esta linha?" })).toBeTruthy();
  });
});
