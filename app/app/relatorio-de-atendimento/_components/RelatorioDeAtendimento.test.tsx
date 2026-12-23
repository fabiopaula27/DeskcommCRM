import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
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
import { BarraDeFiltros } from "./BarraDeFiltros";
import { Kpi } from "./Kpi";
import { diasDoPreset, filtrosDosCampos, RelatorioDeAtendimentoClient } from "./RelatorioDeAtendimentoClient";

const filtros = { from: "2026-12-01T03:00:00.000Z", to: "2026-12-08T03:00:00.000Z" };
function responde(data: unknown, meta: Record<string, unknown> = {}) {
  useAtendimentoV2.mockReturnValue({ data: { data, meta }, isLoading: false, isError: false });
}
beforeEach(() => useAtendimentoV2.mockReset());

describe("Kpi", () => {
  it("1ª resposta menor que a anterior aparece como melhora", () => {
    render(<Kpi rotulo="1ª resposta" valor={120} anterior={240} formato="duracao" menorEMelhor definicao="def" />);
    const v = screen.getByTestId("variacao").querySelector("[data-sentido]");
    expect(v?.getAttribute("data-sentido")).toBe("melhora");
    expect(v?.className).toContain("text-success-fg");
    expect(screen.getByText("melhor que o período anterior")).toBeTruthy();
  });

  it("volume maior que o anterior também é melhora; menor é piora", () => {
    render(<Kpi rotulo="Recebidas" valor={5} anterior={10} definicao="d" />);
    expect(screen.getByText("pior que o período anterior")).toBeTruthy();
  });
});

describe("AbaAtendentes", () => {
  const linha = (user_id: string, nome: string, concluidos: number) => ({
    user_id, nome, recebidos: 0, assumidos: 0, participacoes: 0, concluidos, pendentes: 0,
    transferencias_feitas: 0, transferencias_recebidas: 0, mensagens_humanas: 0,
    primeira_resposta_media_s: null, primeira_resposta_mediana_s: null, nota_media_avaliacao: null,
  });

  it("ordena por concluídos e inverte ao clicar no cabeçalho", () => {
    responde([linha("a", "Ana", 2), linha("b", "Bia", 9), linha("c", "Caio", 5)]);
    render(<AbaAtendentes filtros={filtros} />);
    const nomes = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);
    expect(nomes()).toEqual(["Bia", "Caio", "Ana"]);
    fireEvent.click(screen.getByRole("button", { name: /Concluídos/ }));
    expect(nomes()).toEqual(["Ana", "Caio", "Bia"]);
  });
});

describe("estado indisponível", () => {
  it("sem a migration 9136, explica o que fazer", () => {
    responde(null, { indisponivel: true });
    render(<AbaVisaoGeral filtros={filtros} />);
    expect(screen.getByText("Peça ao administrador para atualizar o banco (migration 9136).")).toBeTruthy();
  });
});

describe("período", () => {
  it("presets e conversão para instantes no fuso", () => {
    expect(diasDoPreset("7d", "2026-12-23")).toEqual({ de: "2026-12-17", ate: "2026-12-23" });
    expect(diasDoPreset("mes", "2026-12-23")).toEqual({ de: "2026-12-01", ate: "2026-12-23" });
    const f = filtrosDosCampos(
      { preset: "hoje", de: "2026-12-23", ate: "2026-12-23", canal: "instagram", user_id: "", setor_id: "" },
      "America/Sao_Paulo",
    );
    expect(f).toEqual({ from: "2026-12-23T03:00:00.000Z", to: "2026-12-24T03:00:00.000Z", canal: "instagram", user_id: undefined, setor_id: undefined });
  });
});

describe("navegação", () => {
  it("tem a entrada logo após Relatórios, para gerente", () => {
    const i = NAV_CATALOG.findIndex((n) => n.href === "/app/relatorios");
    expect(NAV_CATALOG[i + 1]).toMatchObject({ href: "/app/relatorio-de-atendimento", minRole: "manager", group: "analise", sidebar: true });
  });
});

describe("fix round 1", () => {
  it("a definição do KPI abre no foco do teclado", async () => {
    render(<Kpi rotulo="Recebidas" valor={5} anterior={5} definicao="Atendimentos que chegaram." />);
    await act(async () => {
      fireEvent.focus(screen.getByRole("button", { name: "O que é este indicador?" }));
    });
    expect((await screen.findAllByText("Atendimentos que chegaram.")).length).toBeGreaterThan(0);
  });

  it("taxa mostra a variação em p.p.", () => {
    render(<Kpi rotulo="Taxa" valor={0.55} anterior={0.5} formato="pct" definicao="d" />);
    expect(screen.getByTestId("variacao").textContent).toContain("5 p.p.");
  });

  it("período acima de 366 dias é barrado na tela", () => {
    render(
      <BarraDeFiltros
        campos={{ preset: "personalizado", de: "2025-01-01", ate: "2026-01-02", canal: "", user_id: "", setor_id: "" }}
        onChange={() => {}} onPreset={() => {}} onAplicar={() => {}} atendentes={[]} filas={[]}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe("Escolha um período de até 366 dias.");
    expect((screen.getByRole("button", { name: "Aplicar" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Fila") as HTMLSelectElement).disabled).toBe(true);
  });

  it("no celular o chat monta uma vez só e mantém o estado ao abrir e fechar", async () => {
    responde(null, { indisponivel: true });
    let montagens = 0;
    function ChatFalso() {
      useEffect(() => {
        montagens += 1;
      }, []);
      return <p>chat-de-teste</p>;
    }
    render(<RelatorioDeAtendimentoClient tz="America/Sao_Paulo" atendentes={[]} filas={[]} chat={() => <ChatFalso />} sugestoes={() => null} />);
    const abrir = screen.getByRole("button", { name: "Perguntar à IA" });
    for (let i = 0; i < 2; i++) {
      await act(async () => fireEvent.click(abrir));
      const janela = await screen.findByRole("dialog");
      expect(within(janela).getByText("chat-de-teste")).toBeTruthy();
      await act(async () => fireEvent.keyDown(janela, { key: "Escape" }));
    }
    expect(montagens).toBe(1);
  });

  it("no celular, ao mover o nó do chat para o diálogo, a lista volta ao fim", async () => {
    responde(null, { indisponivel: true });
    let topo = 0;
    function ChatComLista() {
      return (
        <div
          data-rolar-ao-fim
          ref={(el) => {
            if (!el) return;
            Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 900 });
            Object.defineProperty(el, "scrollTop", { configurable: true, get: () => topo, set: (v: number) => { topo = v; } });
          }}
        >
          lista
        </div>
      );
    }
    render(<RelatorioDeAtendimentoClient tz="America/Sao_Paulo" atendentes={[]} filas={[]} chat={() => <ChatComLista />} sugestoes={() => null} />);
    topo = 0;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Perguntar à IA" })));
    await screen.findByRole("dialog");
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(topo).toBe(900);
  });
});
