import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const { patchMock, deleteMock, toastError } = vi.hoisted(() => ({
  patchMock: vi.fn(async () => ({ data: { agent: {} } })),
  deleteMock: vi.fn(async () => ({ data: {} })),
  toastError: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { patch: patchMock, get: vi.fn(), post: vi.fn(), delete: deleteMock },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: toastError } }));

vi.mock("@/app/app/ai/agents/[id]/_components/ModelPicker", () => ({
  ModelPicker: (p: { provider: string; value: string; onChange: (m: string) => void }) => (
    <div data-testid="model-picker" data-provider={p.provider}>
      <label htmlFor="mp">Modelo</label>
      <input id="mp" value={p.value} onChange={(e) => p.onChange(e.target.value)} />
    </div>
  ),
}));

import { PERMISSOES_PADRAO } from "@/lib/agente-do-sistema/config";
import { SystemAgentForm, type SystemAgentRow } from "./_form";

beforeAll(() => {
  // Radix Select no jsdom.
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  patchMock.mockClear();
  deleteMock.mockClear();
  toastError.mockClear();
  vi.unstubAllGlobals();
});

const AGENTE: SystemAgentRow = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Organizador",
  enabled: true,
  instructions: "",
  credential_id: null,
  model: null,
  pipeline_ids: ["p1"],
  permissions: { ...PERMISSOES_PADRAO },
  read_media: true,
  daily_run_limit: 500,
};

function renderizar(over: Partial<React.ComponentProps<typeof SystemAgentForm>> = {}) {
  return render(
    <SystemAgentForm
      agent={AGENTE}
      pipelines={[
        { id: "p1", name: "Vendas" },
        { id: "p2", name: "Pós-venda" },
      ]}
      credentials={[]}
      otherAgents={[]}
      limiteAtingidoHoje={false}
      canEdit
      {...over}
    />,
  );
}

describe("SystemAgentForm", () => {
  it("renderiza as 9 permissões com o padrão on/on/on/on/off/off/off/off/off", () => {
    renderizar();
    const switches = screen.getAllByRole("switch", { name: /^Permissão:/ });
    expect(switches).toHaveLength(9);
    expect(switches.map((s) => s.getAttribute("aria-checked"))).toEqual([
      "true", "true", "true", "true", "false", "false", "false", "false", "false",
    ]);
    expect(screen.getByText("Este agente nunca envia mensagens ao cliente.")).toBeTruthy();
  });

  it("o limite mostra 500 e salva 800 por PATCH", async () => {
    renderizar();
    const limite = screen.getByLabelText("Limite diário de execuções") as HTMLInputElement;
    expect(limite.value).toBe("500");
    fireEvent.change(limite, { target: { value: "800" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    const [url, body] = patchMock.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(url).toBe(`/api/v1/ai/system-agents/${AGENTE.id}`);
    expect(body.daily_run_limit).toBe(800);
  });

  it("mostra o aviso de limite quando atingido hoje", () => {
    renderizar({ limiteAtingidoHoje: true });
    expect(screen.getByText("Limite diário atingido — volta amanhã")).toBeTruthy();
  });

  it("não mostra o aviso de limite quando não atingido", () => {
    renderizar();
    expect(screen.queryByText("Limite diário atingido — volta amanhã")).toBeNull();
  });

  it("avisa quando outro agente cobre o mesmo funil", () => {
    renderizar({ otherAgents: [{ id: "x", name: "Outro", pipeline_ids: ["p1"] }] });
    expect(screen.getByText(/Outro agente do sistema também cobre/)).toBeTruthy();
  });

  describe("Preencher produtos e serviços", () => {
    const FONTE = "De onde tirar a informação";
    const ligar = () =>
      userEvent.click(screen.getByRole("switch", { name: "Permissão: Preencher produtos e serviços" }));

    it("a fonte só aparece com a permissão ligada, e abre em «Da conversa»", async () => {
      renderizar();
      expect(screen.queryByText(FONTE)).toBeNull();
      await ligar();
      expect(screen.getByText(FONTE)).toBeTruthy();
      expect((screen.getByRole("radio", { name: "Da conversa" }) as HTMLInputElement).checked).toBe(true);
      expect(screen.getByRole("radio", { name: "Somente de documento ou foto" })).toBeTruthy();
      expect(
        screen.getByRole("radio", { name: "Do que estiver disponível (conversa, documento ou foto)" }),
      ).toBeTruthy();
    });

    describe("produto padrão", () => {
      const ROTULO = "Quando não identificar o produto, lançar em:";
      const PRODUTOS = [
        { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", nome: "Armário" },
        { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", nome: "Projeto" },
      ];

      it("só aparece com a permissão ligada; abre em «Nenhum (ignorar o item)» e lista os produtos ativos", async () => {
        renderizar({ produtosAtivos: PRODUTOS });
        expect(screen.queryByLabelText(ROTULO)).toBeNull();
        await ligar();
        const sel = screen.getByLabelText(ROTULO) as HTMLSelectElement;
        expect(sel.value).toBe("");
        expect([...sel.options].map((o) => o.text)).toEqual(["Nenhum (ignorar o item)", "Armário", "Projeto"]);
      });

      it("não aparece no agente de atendimento", () => {
        renderizar({ agent: { ...AGENTE, kind: "atendimento" }, produtosAtivos: PRODUTOS });
        expect(screen.queryByLabelText(ROTULO)).toBeNull();
      });

      it("salvar envia produtos_padrao_id escolhido, e null ao voltar para «Nenhum»", async () => {
        renderizar({ produtosAtivos: PRODUTOS });
        await ligar();
        await userEvent.selectOptions(screen.getByLabelText(ROTULO), PRODUTOS[1]!.id);
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
        await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
        const [, b1] = patchMock.mock.calls[0] as unknown as [string, { permissions: Record<string, unknown> }];
        expect(b1.permissions.produtos_padrao_id).toBe(PRODUTOS[1]!.id);
        await userEvent.selectOptions(screen.getByLabelText(ROTULO), "");
        fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
        await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(2));
        const [, b2] = patchMock.mock.calls[1] as unknown as [string, { permissions: Record<string, unknown> }];
        expect(b2.permissions.produtos_padrao_id).toBeNull();
      });

      it("agente com padrão gravado abre com ele selecionado", async () => {
        renderizar({
          produtosAtivos: PRODUTOS,
          agent: { ...AGENTE, permissions: { ...PERMISSOES_PADRAO, produtos: true, produtos_padrao_id: PRODUTOS[0]!.id } },
        });
        expect((screen.getByLabelText(ROTULO) as HTMLSelectElement).value).toBe(PRODUTOS[0]!.id);
      });
    });

    it("agente antigo sem as chaves no jsonb: abre desligado e, ao ligar, em «Da conversa», sem aviso", async () => {
      renderizar({ agent: { ...AGENTE, read_media: false, permissions: { nota: true } as never } });
      const sw = screen.getByRole("switch", { name: "Permissão: Preencher produtos e serviços" });
      expect(sw.getAttribute("aria-checked")).toBe("false");
      await ligar();
      expect((screen.getByRole("radio", { name: "Da conversa" }) as HTMLInputElement).checked).toBe(true);
      expect(screen.queryByText("Ler foto e documento")).toBeNull();
    });

    it("não aparece no agente de atendimento", () => {
      renderizar({ agent: { ...AGENTE, kind: "atendimento" } });
      expect(screen.queryByText("Preencher produtos e serviços")).toBeNull();
    });

    it("avisa quando a fonte lê mídia e a leitura de foto e documento está desligada", async () => {
      renderizar({ agent: { ...AGENTE, read_media: false } });
      await ligar();
      expect(screen.queryByText(/Ligue/)).toBeNull();
      await userEvent.click(screen.getByRole("radio", { name: "Somente de documento ou foto" }));
      expect(screen.getByText("Ler foto e documento").tagName).toBe("STRONG");
    });

    it("não avisa com a leitura ligada em algum tipo", async () => {
      renderizar({
        agent: {
          ...AGENTE,
          read_media: true,
          media_settings: { foto: { ativo: true, origem: "ambos", instrucao: "x" } },
        },
      });
      await ligar();
      await userEvent.click(screen.getByRole("radio", { name: "Somente de documento ou foto" }));
      expect(screen.queryByText("Ler foto e documento")).toBeNull();
    });

    it("salvar envia produtos e produtos_fonte", async () => {
      renderizar();
      await ligar();
      await userEvent.click(
        screen.getByRole("radio", { name: "Do que estiver disponível (conversa, documento ou foto)" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await waitFor(() => expect(patchMock).toHaveBeenCalled());
      const [, body] = patchMock.mock.calls[0] as unknown as [string, { permissions: Record<string, unknown> }];
      expect(body.permissions.produtos).toBe(true);
      expect(body.permissions.produtos_fonte).toBe("ambos");
    });
  });

  describe("A inteligência que ele usa", () => {
    const CREDS = [
      { id: "c-ant", label: "Minha Anthropic", provider: "anthropic", api_key_last4: "1111", validated_at: "2026-01-01T00:00:00Z", validation_error: null, is_active: true, created_at: "2026-01-01T00:00:00Z" },
      { id: "c-oai", label: "Minha OpenAI", provider: "openai", api_key_last4: "2222", validated_at: "2026-01-01T00:00:00Z", validation_error: null, is_active: true, created_at: "2026-01-01T00:00:00Z" },
    ];

    it("mostra empresa, modelo e chave; sem escolha abre em Configuração de IA da organização", () => {
      renderizar({ credentials: CREDS });
      expect(screen.getByText("Empresa de inteligência artificial")).toBeTruthy();
      expect(screen.getByRole("combobox", { name: "Empresa de inteligência artificial" }).textContent).toContain(
        "Configuração de IA da organização",
      );
    });

    it("empresa inicial vem do provedor da credencial gravada", () => {
      renderizar({ credentials: CREDS, agent: { ...AGENTE, credential_id: "c-oai", model: "gpt-x" } });
      expect(screen.getByTestId("model-picker").getAttribute("data-provider")).toBe("openai");
      expect(screen.getByText("Chave de acesso")).toBeTruthy();
      expect(screen.getByRole("combobox", { name: "Chave de acesso" }).textContent).toContain("Minha OpenAI");
      expect(screen.queryByText(/Minha Anthropic/)).toBeNull();
    });

    it("empresa inicial vem do prefixo do modelo quando não há credencial", () => {
      renderizar({ credentials: CREDS, agent: { ...AGENTE, model: "anthropic/claude-sonnet-4-6" } });
      expect(screen.getByTestId("model-picker").getAttribute("data-provider")).toBe("anthropic");
    });

    it("Configuração de IA da organização grava credential_id null e model null", async () => {
      renderizar({ credentials: CREDS, agent: { ...AGENTE, credential_id: "c-oai", model: "gpt-x" } });
      const empresa = screen.getByRole("combobox", { name: "Empresa de inteligência artificial" });
      await userEvent.click(empresa);
      await userEvent.click(await screen.findByRole("option", { name: "Configuração de IA da organização" }));
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await waitFor(() => expect(patchMock).toHaveBeenCalled());
      const body = (patchMock.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
      expect(body.credential_id).toBeNull();
      expect(body.model).toBeNull();
    });

    it("sem IA padrão, \"Padrão da organização\" não é oferecido", async () => {
      renderizar({ credentials: CREDS });
      await userEvent.click(screen.getByRole("combobox", { name: "Empresa de inteligência artificial" }));
      expect(await screen.findByRole("option", { name: "Configuração de IA da organização" })).toBeTruthy();
      expect(screen.queryByRole("option", { name: "Padrão da organização" })).toBeNull();
    });

    it("com IA padrão: \"Padrão da organização\" grava usa_ia_padrao e mostra o par", async () => {
      renderizar({ credentials: CREDS, iaPadrao: { provider: "anthropic", model: "claude-do-plano" } });
      await userEvent.click(screen.getByRole("combobox", { name: "Empresa de inteligência artificial" }));
      await userEvent.click(await screen.findByRole("option", { name: "Padrão da organização" }));
      expect(screen.getByText(/IA fornecida pelo seu plano:/).textContent).toContain("Anthropic (Claude) · claude-do-plano");
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await waitFor(() => expect(patchMock).toHaveBeenCalled());
      const body = (patchMock.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
      expect(body).toMatchObject({ usa_ia_padrao: true, credential_id: null, model: null });
    });

    it("trocar a empresa limpa modelo e chave", async () => {
      renderizar({ credentials: CREDS, agent: { ...AGENTE, credential_id: "c-oai", model: "gpt-x" } });
      await userEvent.click(screen.getByRole("combobox", { name: "Empresa de inteligência artificial" }));
      await userEvent.click(await screen.findByRole("option", { name: /Anthropic/ }));
      expect(screen.getByTestId("model-picker").getAttribute("data-provider")).toBe("anthropic");
      expect((screen.getByLabelText("Modelo") as HTMLInputElement).value).toBe("");
      expect(screen.queryByText(/Minha OpenAI/)).toBeNull();
    });

    it("empresa escolhida sem chave: não salva e mostra o erro", async () => {
      renderizar({ credentials: CREDS });
      await userEvent.click(screen.getByRole("combobox", { name: "Empresa de inteligência artificial" }));
      await userEvent.click(await screen.findByRole("option", { name: /Anthropic/ }));
      expect(screen.getByText("Escolha a chave de acesso da empresa de inteligência artificial.")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await new Promise((r) => setTimeout(r, 20));
      expect(patchMock).not.toHaveBeenCalled();
    });

    it("chave salva fora da lista ativa + modelo solto: editar só o resto mantém os dois", async () => {
      renderizar({
        credentials: CREDS,
        agent: { ...AGENTE, credential_id: "c-inativa", model: "gpt-4o" },
      });
      fireEvent.change(screen.getByLabelText("Instruções"), { target: { value: "novo" } });
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await waitFor(() => expect(patchMock).toHaveBeenCalled());
      const body = (patchMock.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
      expect(body.credential_id).toBe("c-inativa");
      expect(body.model).toBe("gpt-4o");
      expect(body.instructions).toBe("novo");
    });
  });

  describe("Leitura guiada de foto e documento", () => {
    const corpo = () => (patchMock.mock.calls[0] as unknown as [string, Record<string, any>])[1];

    it("com 'Ler fotos e documentos' desligado não mostra Foto nem Documento", () => {
      renderizar({ agent: { ...AGENTE, read_media: false } });
      expect(screen.queryByRole("switch", { name: "Foto" })).toBeNull();
      expect(screen.queryByRole("switch", { name: "Documento" })).toBeNull();
    });

    it("ligado mostra Foto e Documento desligados, sem opções", () => {
      renderizar();
      expect(screen.getByRole("switch", { name: "Foto" }).getAttribute("aria-checked")).toBe("false");
      expect(screen.getByRole("switch", { name: "Documento" })).toBeTruthy();
      expect(screen.queryByText("De quem ler")).toBeNull();
      expect(screen.queryByLabelText("Instrução para a IA")).toBeNull();
    });

    it("tipo ligado mostra De quem ler (padrão Só da equipe), exemplo e instrução; salva em media_settings", async () => {
      renderizar();
      await userEvent.click(screen.getByRole("switch", { name: "Foto" }));
      expect(screen.getByText("De quem ler")).toBeTruthy();
      expect(screen.getByRole("combobox", { name: "De quem ler" }).textContent).toContain("Só da equipe");
      expect(screen.getByLabelText("Exemplo de foto").getAttribute("accept")).toBe("image/jpeg,image/png,image/webp");
      fireEvent.change(screen.getByLabelText("Instrução para a IA"), { target: { value: "Leia o valor" } });
      await userEvent.click(screen.getByRole("combobox", { name: "De quem ler" }));
      await userEvent.click(await screen.findByRole("option", { name: "Dos dois" }));
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await waitFor(() => expect(patchMock).toHaveBeenCalled());
      expect(corpo().media_settings.foto).toEqual({ ativo: true, origem: "ambos", instrucao: "Leia o valor" });
      expect(corpo().media_settings.documento).toEqual({ ativo: false, origem: "equipe", instrucao: "" });
    });

    it("documento aceita só PDF", async () => {
      renderizar();
      await userEvent.click(screen.getByRole("switch", { name: "Documento" }));
      expect(screen.getByLabelText("Exemplo de documento").getAttribute("accept")).toBe("application/pdf");
    });

    it("mostra o exemplo gravado e Remover chama DELETE com o tipo", async () => {
      renderizar({
        agent: {
          ...AGENTE,
          media_settings: { foto: { ativo: true, origem: "lead", instrucao: "x", exemplo_path: "org/system-agents/a/foto-exemplo.png" } },
        },
      });
      expect(screen.getByText("foto-exemplo.png")).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Remover exemplo de foto" }));
      await waitFor(() => expect(deleteMock).toHaveBeenCalled());
      expect((deleteMock.mock.calls[0] as unknown as [string])[0]).toBe(
        `/api/v1/ai/system-agents/${AGENTE.id}/exemplo?tipo=foto`,
      );
      await waitFor(() => expect(screen.queryByText("foto-exemplo.png")).toBeNull());
    });

    it("envia o exemplo por multipart e mostra o erro do servidor em toast", async () => {
      const fetchMock = vi.fn(async () => ({
        ok: false,
        json: async () => ({ error: { message: "Formato inválido. Envie JPG, PNG ou WebP." } }),
      }));
      vi.stubGlobal("fetch", fetchMock);
      renderizar({
        agent: { ...AGENTE, media_settings: { foto: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null } } },
      });
      const arq = new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" });
      await userEvent.upload(screen.getByLabelText("Exemplo de foto"), arq);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(`/api/v1/ai/system-agents/${AGENTE.id}/exemplo`);
      expect(init.method).toBe("POST");
      expect((init.body as FormData).get("tipo")).toBe("foto");
      await waitFor(() => expect(toastError).toHaveBeenCalledWith("Formato inválido. Envie JPG, PNG ou WebP."));
    });

    it("upload bem-sucedido passa a mostrar o nome do arquivo", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, json: async () => ({ data: { exemplo_path: "o/system-agents/a/documento-exemplo.pdf" } }) })),
      );
      renderizar({
        agent: { ...AGENTE, media_settings: { documento: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null } } },
      });
      await userEvent.upload(
        screen.getByLabelText("Exemplo de documento"),
        new File([new Uint8Array([1])], "x.pdf", { type: "application/pdf" }),
      );
      expect(await screen.findByText("documento-exemplo.pdf")).toBeTruthy();
    });
  });

  describe("Corrida entre Salvar e o exemplo", () => {
    it("durante um upload pendente o Salvar fica desabilitado", async () => {
      let soltar: (v: unknown) => void = () => {};
      vi.stubGlobal("fetch", vi.fn(() => new Promise((r) => { soltar = r; })));
      renderizar({
        agent: { ...AGENTE, media_settings: { foto: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null } } },
      });
      await userEvent.upload(
        screen.getByLabelText("Exemplo de foto"),
        new File([new Uint8Array([1])], "a.png", { type: "image/png" }),
      );
      await waitFor(() => expect(screen.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(true));
      soltar({ ok: true, json: async () => ({ data: { exemplo_path: "o/system-agents/a/foto-exemplo.png" } }) });
      await waitFor(() => expect(screen.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(false));
    });

    it("durante o salvamento o upload fica desabilitado", async () => {
      let soltar: (v: unknown) => void = () => {};
      patchMock.mockImplementationOnce(() => new Promise((r) => { soltar = r as (v: unknown) => void; }) as never);
      renderizar({
        agent: { ...AGENTE, media_settings: { foto: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null } } },
      });
      fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
      await waitFor(() => expect((screen.getByLabelText("Exemplo de foto") as HTMLInputElement).disabled).toBe(true));
      soltar({ data: {} });
    });

    it("avisa que o exemplo é salvo na hora", () => {
      renderizar({
        agent: { ...AGENTE, media_settings: { foto: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null } } },
      });
      expect(screen.getByText(/O exemplo é salvo na hora/)).toBeTruthy();
    });

  });
});

describe("SystemAgentForm — tipo de agente", () => {
  it("escolher Agente de atendimento esconde permissões e mostra os critérios; peso ≠ 100 desabilita Salvar", async () => {
    renderizar();
    expect(screen.getByText("Mover de etapa no funil")).toBeTruthy();
    vi.stubGlobal("confirm", vi.fn(() => true));
    await userEvent.click(screen.getByRole("radio", { name: "Agente de atendimento" }));
    expect(screen.queryByText("Mover de etapa no funil")).toBeNull();
    expect(screen.getAllByText("Comunicação").length).toBeGreaterThan(0);
    fireEvent.change(screen.getAllByLabelText("Peso de Resolução")[0], { target: { value: "10" } });
    expect(screen.getByText("Total: 90/100")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Salvar" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("trocar o tipo pede confirmação e não troca se recusada", async () => {
    renderizar();
    vi.stubGlobal("confirm", vi.fn(() => false));
    await userEvent.click(screen.getByRole("radio", { name: "Agente de atendimento" }));
    expect(screen.getByText("Mover de etapa no funil")).toBeTruthy();
  });

  it("salva kind e evaluation_settings", async () => {
    renderizar({ agent: { ...AGENTE, kind: "atendimento" } });
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(patchMock).toHaveBeenCalled());
    const body = (patchMock.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
    expect(body.kind).toBe("atendimento");
    expect(body.evaluation_settings).toBeTruthy();
  });
});
