import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { NovaBuscaReceita } from "./_form";
import { ConfigReceitaDialog } from "./_config-dialog";
import { agendamentoReceitaSchema, buscaReceitaInputSchema } from "@/lib/prospecting/receita/busca-schema";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function abrirAba(nome: string) {
  fireEvent.click(screen.getByRole("tab", { name: nome }));
}

function renderizar() {
  return render(<NovaBuscaReceita configurado onConfigurar={vi.fn()} onCriada={vi.fn()} />);
}

describe("Nova busca na Receita", () => {
  it("aba Informações não tem campo de webhook", () => {
    renderizar();
    expect(screen.getByLabelText("Nome da busca")).toBeInTheDocument();
    expect(screen.queryByLabelText(/webhook/i)).toBeNull();
    expect(screen.queryByText(/webhook/i)).toBeNull();
  });

  it("os filtros capital social, idade e score não aparecem", () => {
    renderizar();
    abrirAba("Filtros");
    expect(screen.getByRole("group", { name: "Estados (UF)" })).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox", { name: /^[A-Z]{2}$/ })).toHaveLength(27);
    expect(screen.queryByText(/capital social/i)).toBeNull();
    expect(screen.queryByText(/\bidade/i)).toBeNull();
    expect(screen.queryByText(/score/i)).toBeNull();
  });

  it("Salvar fica desabilitado sem nome ou sem CNAE/UF", () => {
    renderizar();
    const salvar = () => screen.getByRole("button", { name: "Salvar busca" });
    expect(salvar()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Nome da busca"), { target: { value: "Padarias SP" } });
    expect(salvar()).toBeDisabled();

    abrirAba("Filtros");
    fireEvent.change(screen.getByLabelText("CNAEs"), { target: { value: "1091102" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar CNAE" }));
    expect(salvar()).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    expect(salvar()).toBeEnabled();

    abrirAba("Informações");
    fireEvent.change(screen.getByLabelText("Nome da busca"), { target: { value: "" } });
    expect(salvar()).toBeDisabled();
  });

  it("estimativa = limite diário × dias marcados × semanas", () => {
    renderizar();
    abrirAba("Agendamento");
    fireEvent.change(screen.getByLabelText("Limite diário de empresas"), {
      target: { value: "50" },
    });
    fireEvent.change(screen.getByLabelText("Duração (semanas)"), { target: { value: "2" } });
    // Padrão: segunda a sexta (5 dias).
    expect(screen.getByText("~500 empresas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Sáb" }));
    expect(screen.getByText("~600 empresas")).toBeInTheDocument();
  });

  it("sem integração mostra Configurar integração e esconde o formulário", () => {
    const onConfigurar = vi.fn();
    render(<NovaBuscaReceita configurado={false} onConfigurar={onConfigurar} onCriada={vi.fn()} />);
    expect(screen.queryByLabelText("Nome da busca")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Configurar integração" }));
    expect(onConfigurar).toHaveBeenCalled();
  });
});

describe("Regras e erros", () => {
  it("prévia exige CNAE e UF, como o salvar", () => {
    renderizar();
    abrirAba("Filtros");
    const previa = () => screen.getByRole("button", { name: "Pré-visualizar (amostra + contagem)" });
    expect(previa()).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    expect(previa()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("CNAEs"), { target: { value: "1091102" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar CNAE" }));
    expect(previa()).toBeEnabled();
  });

  it("falha de rede vira mensagem em português", async () => {
    api.post.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderizar();
    abrirAba("Filtros");
    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    fireEvent.change(screen.getByLabelText("CNAEs"), { target: { value: "1091102" } });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar CNAE" }));
    fireEvent.click(screen.getByRole("button", { name: "Pré-visualizar (amostra + contagem)" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível pré-visualizar. Confira a conexão e tente de novo.",
    );
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it("Remover pede confirmação antes do DELETE", async () => {
    api.delete.mockResolvedValue({ data: { configurado: false } });
    render(
      <ConfigReceitaDialog
        aberto
        onAbertoChange={vi.fn()}
        config={{ configurado: true, base_url: "https://r.test", api_key_last4: "abcd" }}
        onMudou={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Chave da API")).toHaveAttribute("placeholder", "••••abcd");
    fireEvent.click(screen.getByRole("button", { name: "Remover" }));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar remoção" }));
    await vi.waitFor(() => expect(api.delete).toHaveBeenCalledWith("/api/v1/prospecting/receita/config"));
  });

  it("mensagens dos schemas estão em português", () => {
    const ag = agendamentoReceitaSchema.safeParse({
      limite_diario: 0,
      intervalo_segundos: -1,
      hora_inicio: "9h",
      hora_fim: "x",
      fuso: "",
      dias: [],
      semanas: 13,
    });
    const busca = buscaReceitaInputSchema.safeParse({
      name: "x",
      niche: "",
      blacklist_cnpjs: ["1"],
      filtros: {},
      agendamento: {
        limite_diario: "a",
        intervalo_segundos: 1,
        hora_inicio: "08:00",
        hora_fim: "09:00",
        fuso: "America/Sao_Paulo",
        dias: [1],
        semanas: 1,
      },
      enriquecimento: { dados_socios: true, apenas_socio_admin: true, verificar_whatsapp: true, permitir_duplicados: false },
    });
    const msgs = [...(ag.error?.issues ?? []), ...(busca.error?.issues ?? [])].map((i) => i.message);
    expect(msgs.length).toBeGreaterThan(5);
    for (const m of msgs) expect(m).not.toMatch(/\b(Too|Invalid|Expected|must|String)\b/);
  });
});
