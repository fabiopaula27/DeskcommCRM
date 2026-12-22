/**
 * A tela "Campos personalizados" — lista por funil, popup de criar/editar e
 * exclusão. A gravação é o array `fields` inteiro do funil, pela MESMA action
 * de Configurações › Funis (`updatePipelineConfig`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock("@/app/actions/settings/updatePipelineConfig", () => ({
  updatePipelineConfig: vi.fn(async () => ({ ok: true })),
}));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

import { updatePipelineConfig } from "@/app/actions/settings/updatePipelineConfig";
import { MENSAGEM_DO_TETO_DE_CAMPOS_DO_NEGOCIO, type CustomFieldDef } from "@/lib/schemas/settings";
import { CamposPersonalizadosClient } from "./_client";

const mockAction = vi.mocked(updatePipelineConfig);

const funis: { id: string; name: string; fields: CustomFieldDef[] }[] = [
  {
    id: "f1",
    name: "Vendas",
    fields: [
      { key: "cpf", label: "CPF", type: "text" },
      { key: "cpf", label: "CPF", type: "text", escopo: "contato" },
      { key: "origem", label: "Origem", type: "text" },
    ],
  },
  {
    id: "f2",
    name: "Pós-venda",
    fields: [{ key: "aniversario", label: "Aniversário", type: "date", escopo: "contato" }],
  },
];
const etapas = [
  { id: "e1", pipeline_id: "f1", name: "Entrada", is_archived: false },
  { id: "e2", pipeline_id: "f2", name: "Onboarding", is_archived: false },
];

function renderTela(canEdit = true) {
  return render(<CamposPersonalizadosClient funis={funis} etapas={etapas} canEdit={canEdit} />);
}

async function escolher(rotulo: string, opcao: string) {
  await userEvent.click(screen.getByRole("combobox", { name: rotulo }));
  await userEvent.click(await screen.findByRole("option", { name: opcao }));
}

beforeEach(() => {
  mockAction.mockReset();
  mockAction.mockResolvedValue({ ok: true });
  refresh.mockReset();
});

describe("CamposPersonalizadosClient", () => {
  it("renderiza uma linha por campo com nome, tipo, funil e a quem pertence", () => {
    renderTela();
    const cpf = screen.getByRole("row", { name: /CPF/ });
    expect(within(cpf).getByText("Texto curto")).toBeTruthy();
    expect(within(cpf).getByText("Vendas")).toBeTruthy();
    expect(within(cpf).getByText("Ambos")).toBeTruthy();
    expect(within(screen.getByRole("row", { name: /Origem/ })).getByText("Negócio")).toBeTruthy();
    expect(within(screen.getByRole("row", { name: /Aniversário/ })).getByText("Contato")).toBeTruthy();
  });

  it("o filtro de funil esconde as linhas de outro funil", async () => {
    renderTela();
    await escolher("Filtrar por funil", "Pós-venda");
    expect(screen.queryByRole("row", { name: /CPF/ })).toBeNull();
    expect(screen.getByRole("row", { name: /Aniversário/ })).toBeTruthy();
  });

  it("Criar novo campo abre o popup com Funil, Tipo e Pertence a", async () => {
    renderTela();
    await userEvent.click(screen.getByRole("button", { name: "Criar novo campo" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Funil" })).toBeTruthy();
    expect(within(dialog).getByRole("combobox", { name: "Tipo" })).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("combobox", { name: "Este campo pertence a" }));
    for (const nome of ["Negócio", "Contato", "Ambos"]) {
      expect(await screen.findByRole("option", { name: nome })).toBeTruthy();
    }
  });

  it("salvar Ambos grava as duas definições no funil", async () => {
    renderTela();
    await userEvent.click(screen.getByRole("button", { name: "Criar novo campo" }));
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Cidade natal" } });
    await escolher("Este campo pertence a", "Ambos");
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mockAction).toHaveBeenCalledTimes(1));
    const [funilId, patch] = mockAction.mock.calls[0]!;
    expect(funilId).toBe("f1");
    const novos = patch.fields!.filter((c) => c.key === "cidade_natal");
    expect(novos).toHaveLength(2);
    expect(novos.map((c) => c.escopo ?? "negocio").sort()).toEqual(["contato", "negocio"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(refresh).toHaveBeenCalled();
  });

  it("trocar de funil no popup limpa as etapas marcadas", async () => {
    renderTela();
    await userEvent.click(screen.getByRole("button", { name: "Criar novo campo" }));
    const entrada = screen.getByRole("checkbox", { name: "Exigir em Entrada" }) as HTMLInputElement;
    await userEvent.click(entrada);
    expect(entrada.checked).toBe(true);
    await escolher("Funil", "Pós-venda");
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Plano" } });
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mockAction).toHaveBeenCalledTimes(1));
    const [funilId, patch] = mockAction.mock.calls[0]!;
    expect(funilId).toBe("f2");
    const novo = patch.fields!.find((c) => c.key === "plano")!;
    expect(novo.obrigatorio_em).toBeUndefined();
  });

  it("nome repetido mostra o erro e não chama a action", async () => {
    renderTela();
    await userEvent.click(screen.getByRole("button", { name: "Criar novo campo" }));
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Origem" } });
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Já existe um campo com esse nome neste funil")).toBeTruthy();
    expect(mockAction).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("falha da action mantém o popup aberto com a mensagem e a lista intacta", async () => {
    mockAction.mockResolvedValue({ ok: false, error: "forbidden_role" });
    renderTela();
    await userEvent.click(screen.getByRole("button", { name: "Criar novo campo" }));
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Novo" } });
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("row", { name: /^Novo/ })).toBeNull();
  });

  it("sem canEdit não há botão de criar nem lixeira", () => {
    renderTela(false);
    expect(screen.queryByRole("button", { name: "Criar novo campo" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /Excluir/ })).toHaveLength(0);
  });

  it("excluir pede confirmação e grava o funil sem o campo", async () => {
    renderTela();
    await userEvent.click(screen.getByRole("button", { name: "Excluir CPF" }));
    expect(
      await screen.findByText("Excluir o campo? Os valores já preenchidos continuam guardados."),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Excluir" }));
    await waitFor(() => expect(mockAction).toHaveBeenCalledTimes(1));
    const [funilId, patch] = mockAction.mock.calls[0]!;
    expect(funilId).toBe("f1");
    expect(patch.fields!.map((c) => c.key)).toEqual(["origem"]);
  });

  it("funil no teto de campos do negócio mostra a mensagem do teto e não grava", async () => {
    const cheio = Array.from({ length: 50 }, (_, i) => ({
      key: `c${i}`,
      label: `C${i}`,
      type: "text" as const,
    }));
    render(
      <CamposPersonalizadosClient
        funis={[{ id: "f9", name: "Cheio", fields: cheio }]}
        etapas={[]}
        canEdit
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Criar novo campo" }));
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Mais um" } });
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText(MENSAGEM_DO_TETO_DE_CAMPOS_DO_NEGOCIO)).toBeTruthy();
    expect(mockAction).not.toHaveBeenCalled();
  });

  it("digitar o valor de uma condição gravada mantém o operador dela", async () => {
    render(
      <CamposPersonalizadosClient
        funis={[
          {
            id: "f1",
            name: "Vendas",
            fields: [
              { key: "origem", label: "Origem", type: "text" },
              {
                key: "detalhe",
                label: "Detalhe",
                type: "text",
                mostrar_quando: { campo: "origem", operador: "contem", valor: "ind" },
              },
            ],
          },
        ]}
        etapas={[]}
        canEdit
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Detalhe" }));
    fireEvent.change(screen.getByLabelText("Valor da condição"), { target: { value: "indicação" } });
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mockAction).toHaveBeenCalledTimes(1));
    const detalhe = mockAction.mock.calls[0]![1].fields!.find((c) => c.key === "detalhe");
    expect(detalhe?.mostrar_quando).toEqual({ campo: "origem", operador: "contem", valor: "indicação" });
  });
});
