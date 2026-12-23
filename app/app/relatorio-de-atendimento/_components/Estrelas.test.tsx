import { act, fireEvent, render, screen, within } from "@testing-library/react";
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

  it("0 estrelas: nenhum recorte preenchido", () => {
    render(<Estrelas valor={0} />);
    const el = screen.getByRole("img", { name: "0 de 5 estrelas" });
    expect(el.querySelectorAll("span[style]")).toHaveLength(0);
  });
});

describe("Qualidade do atendimento", () => {
  const AVISO = "Nenhum agente de atendimento ativo — as estrelas aparecem quando um agente avaliar as conversas";

  it("sem agente ativo e 0 avaliadas: aviso com o texto e o link", () => {
    responde({ atual: visao({ avaliacao: { nota_media: null, estrelas: null, avaliadas: 0 } }), anterior: null, agente_atendimento_ativo: false });
    render(<AbaVisaoGeral filtros={filtros} />);
    const aviso = screen.getByTestId("qualidade-sem-agente");
    expect(aviso.textContent).toContain(AVISO);
    expect(within(aviso).getByRole("link").getAttribute("href")).toBe(HREF_AGENTES_DO_SISTEMA);
    expect(NAV_CATALOG.some((n) => n.href === HREF_AGENTES_DO_SISTEMA)).toBe(true);
  });

  it("sem agente ativo mas com avaliações: mostra as estrelas, sem aviso", () => {
    responde({ atual: visao({ avaliacao: { nota_media: 80, estrelas: 4, avaliadas: 1 } }), anterior: null, agente_atendimento_ativo: false });
    render(<AbaVisaoGeral filtros={filtros} />);
    expect(screen.queryByTestId("qualidade-sem-agente")).toBeNull();
    expect(screen.getByRole("img", { name: "4 de 5 estrelas" })).toBeTruthy();
    expect(screen.getByText("1 conversa avaliada")).toBeTruthy();
  });

  it("resposta antiga (sem agente_atendimento_ativo nem avaliacao): sem aviso, ainda sem avaliações", () => {
    responde({ atual: visao(), anterior: null });
    render(<AbaVisaoGeral filtros={filtros} />);
    expect(screen.queryByTestId("qualidade-sem-agente")).toBeNull();
    expect(screen.getByText("Ainda sem avaliações neste período")).toBeTruthy();
  });

  it("variação vem da nota média /20, no singular abaixo de 2", () => {
    responde({
      atual: visao({ avaliacao: { nota_media: 88, estrelas: 4.5, avaliadas: 3 } }),
      anterior: visao({ avaliacao: { nota_media: 80, estrelas: 4, avaliadas: 5 } }),
      agente_atendimento_ativo: true,
    });
    render(<AbaVisaoGeral filtros={filtros} />);
    expect(screen.getByText("3 conversas avaliadas")).toBeTruthy();
    const v = screen.getByTestId("variacao-qualidade").querySelector("[data-sentido]");
    expect(v?.getAttribute("data-sentido")).toBe("melhora");
    expect(v?.textContent).toContain("0,4 estrela");
  });

  it("queda de 2 ou mais usa o plural", () => {
    responde({
      atual: visao({ avaliacao: { nota_media: 40, estrelas: 2, avaliadas: 2 } }),
      anterior: visao({ avaliacao: { nota_media: 90, estrelas: 4.5, avaliadas: 2 } }),
      agente_atendimento_ativo: true,
    });
    render(<AbaVisaoGeral filtros={filtros} />);
    const v = screen.getByTestId("variacao-qualidade").querySelector("[data-sentido]");
    expect(v?.getAttribute("data-sentido")).toBe("piora");
    expect(v?.textContent).toContain("2,5 estrelas");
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

  it("linha de banco antigo (sem origem/estrelas) é da equipe e mostra —", () => {
    responde([linha("a", "Ana", 1)]);
    render(<AbaAtendentes filtros={filtros} />);
    const r = screen.getAllByRole("row")[1];
    expect(r.getAttribute("data-origem")).toBe("equipe");
    const celulas = within(r).getAllByRole("cell");
    expect(celulas[celulas.length - 1].textContent).toBe("—");
  });

  it("o tooltip do celular abre no foco do teclado", async () => {
    responde([linha(null, null, 1, { origem: "celular", estrelas: null })]);
    render(<AbaAtendentes filtros={filtros} />);
    await act(async () => {
      screen.getByRole("button", { name: "O que é esta linha?" }).focus();
    });
    expect((await screen.findAllByText("Respostas enviadas pelo WhatsApp do celular; o WhatsApp não informa quem enviou.")).length).toBeGreaterThan(0);
  });
});
