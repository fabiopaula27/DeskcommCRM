import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { CONFIG_DE_AVALIACAO_PADRAO, type ConfigDeAvaliacao } from "@/lib/avaliacao-atendimento/config";
import { ConfigDeAvaliacaoCampos, configDeAvaliacaoValida, somaDoPerfil } from "./ConfigDeAvaliacao";

afterEach(cleanup);

function Wrapper({ inicial, onChange }: { inicial: ConfigDeAvaliacao; onChange?: (c: ConfigDeAvaliacao) => void }) {
  const [v, setV] = useState(inicial);
  return (
    <ConfigDeAvaliacaoCampos
      value={v}
      disabled={false}
      onChange={(c) => {
        setV(c);
        onChange?.(c);
      }}
    />
  );
}

describe("ConfigDeAvaliacaoCampos", () => {
  it("mostra os critérios e Total: 100/100 no padrão", () => {
    render(<Wrapper inicial={CONFIG_DE_AVALIACAO_PADRAO} />);
    expect(screen.getByText("Resolução")).toBeTruthy();
    expect(screen.getAllByText("Total: 100/100").length).toBeGreaterThan(0);
  });

  it("mudar um peso atualiza o total", () => {
    render(<Wrapper inicial={{ ...CONFIG_DE_AVALIACAO_PADRAO, perfis: ["atendimento"] }} />);
    fireEvent.change(screen.getByLabelText("Peso de Resolução"), { target: { value: "10" } });
    expect(screen.getByText("Total: 90/100")).toBeTruthy();
  });

  it("desmarcar um perfil esconde a tabela dele", () => {
    render(<Wrapper inicial={CONFIG_DE_AVALIACAO_PADRAO} />);
    fireEvent.click(screen.getByLabelText("Comercial e vendas"));
    expect(screen.queryByText("Oportunidade")).toBeNull();
  });

  it("validade: soma ≠100, sem perfil, horas e nota fora do limite", () => {
    expect(configDeAvaliacaoValida(CONFIG_DE_AVALIACAO_PADRAO)).toBe(true);
    expect(configDeAvaliacaoValida({ ...CONFIG_DE_AVALIACAO_PADRAO, perfis: [] })).toBe(false);
    expect(configDeAvaliacaoValida({ ...CONFIG_DE_AVALIACAO_PADRAO, avaliar_apos_horas: 0 })).toBe(false);
    expect(configDeAvaliacaoValida({ ...CONFIG_DE_AVALIACAO_PADRAO, nota_minima_alerta: 101 })).toBe(false);
    const c = structuredClone(CONFIG_DE_AVALIACAO_PADRAO);
    c.pesos.atendimento.resolucao = 10;
    expect(somaDoPerfil(c, "atendimento")).toBe(90);
    expect(configDeAvaliacaoValida(c)).toBe(false);
    // perfil desmarcado não conta
    expect(configDeAvaliacaoValida({ ...c, perfis: ["comercial"] })).toBe(true);
  });
});

describe("janela_dias", () => {
  it("aceita 7–90 e avisa fora disso", () => {
    expect(configDeAvaliacaoValida({ ...CONFIG_DE_AVALIACAO_PADRAO, janela_dias: 7 })).toBe(true);
    expect(configDeAvaliacaoValida({ ...CONFIG_DE_AVALIACAO_PADRAO, janela_dias: 90 })).toBe(true);
    expect(configDeAvaliacaoValida({ ...CONFIG_DE_AVALIACAO_PADRAO, janela_dias: 6 })).toBe(false);
    expect(configDeAvaliacaoValida({ ...CONFIG_DE_AVALIACAO_PADRAO, janela_dias: 91 })).toBe(false);
    render(<Wrapper inicial={CONFIG_DE_AVALIACAO_PADRAO} />);
    fireEvent.change(screen.getByLabelText("Avaliar conversas dos últimos"), { target: { value: "120" } });
    expect(screen.getByText("Use um número entre 7 e 90.")).toBeTruthy();
  });
});
