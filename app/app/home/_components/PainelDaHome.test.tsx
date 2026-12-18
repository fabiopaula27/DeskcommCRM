import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { resumirHome } from "@/lib/home/resumo";

import { PainelDaHome } from "./PainelDaHome";

const base = {
  resumo: resumirHome([], new Date("2026-12-18T12:00:00Z"), "America/Sao_Paulo"),
  nomeDaPessoa: "Ana",
  moeda: "BRL",
  fuso: "America/Sao_Paulo",
  escopo: "empresa" as const,
  parcial: false,
};

describe("logo da empresa na saudação", () => {
  it("com logo, mostra o círculo ao lado de Olá", () => {
    render(<PainelDaHome {...base} logoDaEmpresa="https://ex.invalido/logo.png" />);
    const img = screen.getByAltText("Logo da empresa");
    expect(img).toHaveAttribute("src", "https://ex.invalido/logo.png");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Ana");
  });

  it("sem logo, não mostra o círculo", () => {
    render(<PainelDaHome {...base} logoDaEmpresa={null} />);
    expect(screen.queryByAltText("Logo da empresa")).toBeNull();
  });
});
