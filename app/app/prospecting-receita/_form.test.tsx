import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { NovaBuscaReceita } from "./_form";
import { ConfigReceitaDialog } from "./_config-dialog";
import { SeloDeCreditos } from "./_creditos";
import { agendamentoReceitaSchema, buscaReceitaInputSchema } from "@/lib/prospecting/receita/busca-schema";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function abrirAba(nome: string) {
  fireEvent.click(screen.getByRole("tab", { name: nome }));
}

const MUNICIPIOS: Record<string, { codigo: number; nome: string; uf: string }[]> = {
  SP: [
    { codigo: 7107, nome: "SAO PAULO", uf: "SP" },
    { codigo: 6291, nome: "CAMPINAS", uf: "SP" },
  ],
  RJ: [{ codigo: 6001, nome: "RIO DE JANEIRO", uf: "RJ" }],
};

/** Mock do GET: municípios por UF e CNAEs pela busca. */
function mockListas() {
  api.get.mockImplementation(async (path: string) => {
    const url = new URL(path, "http://x");
    if (url.pathname.endsWith("/municipios")) {
      const ufs = (url.searchParams.get("uf") ?? "").split(",");
      return { data: ufs.flatMap((u) => MUNICIPIOS[u] ?? []) };
    }
    return { data: [{ codigo: 1091102, descricao: "Fabricação de produtos de panificação" }] };
  });
}

async function adicionarCnae() {
  mockListas();
  fireEvent.click(screen.getByRole("combobox", { name: "CNAEs (múltiplos)" }));
  fireEvent.change(screen.getByLabelText("Buscar CNAE"), { target: { value: "panific" } });
  fireEvent.click(await screen.findByRole("option", { name: /1091102 — Fabricação/ }));
  fireEvent.keyDown(screen.getByLabelText("Buscar CNAE"), { key: "Escape" });
}

function abrirCidades() {
  fireEvent.click(screen.getByRole("combobox", { name: "Cidades (múltiplas)" }));
}

function renderizar() {
  return render(<NovaBuscaReceita configurado onConfigurar={vi.fn()} onCriada={vi.fn()} />);
}

describe("Selo de créditos", () => {
  it("mostra o saldo em pt-BR, com a data no título", () => {
    render(<SeloDeCreditos creditos={96.75} lidosEm="2026-12-29T12:00:00Z" />);
    expect(screen.getByText("Créditos: 96,75")).toHaveAttribute("title", expect.stringContaining("Atualizado em"));
  });
  it("sem saldo lido, não mostra nada", () => {
    const { container } = render(<SeloDeCreditos creditos={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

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

  it("Salvar fica desabilitado sem nome ou sem CNAE/UF", async () => {
    renderizar();
    const salvar = () => screen.getByRole("button", { name: "Salvar busca" });
    expect(salvar()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Nome da busca"), { target: { value: "Padarias SP" } });
    expect(salvar()).toBeDisabled();

    abrirAba("Filtros");
    await adicionarCnae();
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

describe("Cidades e CNAE por nome", () => {
  it("sem UF o campo de cidades fica desabilitado com ajuda", () => {
    renderizar();
    abrirAba("Filtros");
    expect(screen.getByRole("combobox", { name: "Cidades (múltiplas)" })).toBeDisabled();
    expect(screen.getByText("Escolha um ou mais estados acima para listar as cidades.")).toBeInTheDocument();
  });

  it("abrir mostra a busca; filtra sem acento; clicar marca e mantém aberto; clicar de novo desmarca", async () => {
    mockListas();
    renderizar();
    abrirAba("Filtros");
    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    await vi.waitFor(() => expect(screen.getByRole("combobox", { name: "Cidades (múltiplas)" })).toBeEnabled());
    abrirCidades();
    const busca = screen.getByLabelText("Buscar cidade");
    fireEvent.change(busca, { target: { value: "são" } });
    const op = await screen.findByRole("option", { name: "SAO PAULO — SP" });
    expect(screen.queryByRole("option", { name: "CAMPINAS — SP" })).toBeNull();
    fireEvent.click(op);
    expect(screen.getByRole("option", { name: "SAO PAULO — SP" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Remover SAO PAULO — SP" })).toBeInTheDocument();
    expect(screen.getByLabelText("Buscar cidade")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "SAO PAULO — SP" }));
    expect(screen.queryByRole("button", { name: "Remover SAO PAULO — SP" })).toBeNull();
  });

  it("teclado: seta e Enter escolhem; Escape fecha", async () => {
    mockListas();
    renderizar();
    abrirAba("Filtros");
    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    await vi.waitFor(() => expect(screen.getByRole("combobox", { name: "Cidades (múltiplas)" })).toBeEnabled());
    abrirCidades();
    await screen.findByRole("option", { name: "CAMPINAS — SP" });
    const busca = screen.getByLabelText("Buscar cidade");
    fireEvent.keyDown(busca, { key: "ArrowDown" });
    fireEvent.keyDown(busca, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Remover CAMPINAS — SP" })).toBeInTheDocument();
    fireEvent.keyDown(busca, { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByLabelText("Buscar cidade")).toBeNull());
    expect(screen.getByRole("combobox", { name: "Cidades (múltiplas)" })).toHaveAttribute("aria-expanded", "false");
  });

  it("desmarcar a UF tira as cidades dela", async () => {
    mockListas();
    renderizar();
    abrirAba("Filtros");
    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "RJ" }));
    abrirCidades();
    fireEvent.click(await screen.findByRole("option", { name: "SAO PAULO — SP" }));
    fireEvent.click(screen.getByRole("option", { name: "RIO DE JANEIRO — RJ" }));
    fireEvent.keyDown(screen.getByLabelText("Buscar cidade"), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Remover SAO PAULO — SP" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    expect(screen.queryByRole("button", { name: "Remover SAO PAULO — SP" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remover RIO DE JANEIRO — RJ" })).toBeInTheDocument();
  });

  it("busca de CNAE chama a API e adiciona chip com código e descrição", async () => {
    renderizar();
    abrirAba("Filtros");
    await adicionarCnae();
    expect(
      screen.getByRole("button", { name: "Remover 1091102 — Fabricação de produtos de panificação" }),
    ).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith("/api/v1/prospecting/receita/cnaes?q=panific");
  });

  it("falha ao listar cidades vira mensagem e o formulário segue usável", async () => {
    api.get.mockRejectedValue(new TypeError("Failed to fetch"));
    renderizar();
    abrirAba("Filtros");
    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    expect(
      await screen.findByText("Não foi possível carregar as cidades. Confira a conexão e tente de novo."),
    ).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "RJ" })).toBeEnabled();
  });
});

describe("Regras e erros", () => {
  it("prévia exige CNAE e UF, como o salvar", async () => {
    renderizar();
    abrirAba("Filtros");
    const previa = () => screen.getByRole("button", { name: "Pré-visualizar (amostra)" });
    expect(previa()).toBeDisabled();
    expect(screen.getByText(/consome créditos da API e não salva empresas/)).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    expect(previa()).toBeDisabled();
    await adicionarCnae();
    expect(previa()).toBeEnabled();
  });

  it("falha de rede vira mensagem em português", async () => {
    api.post.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderizar();
    abrirAba("Filtros");
    fireEvent.click(screen.getByRole("checkbox", { name: "SP" }));
    await adicionarCnae();
    fireEvent.click(screen.getByRole("button", { name: "Pré-visualizar (amostra)" }));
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
