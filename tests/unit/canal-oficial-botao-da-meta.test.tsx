/**
 * Conexões › API Oficial (Meta): o formulário de token deu lugar ao botão que
 * abre a janela oficial da Meta (Embedded Signup). Estes casos provam:
 * - sem App ID/config_id na instalação, não há botão quebrado — há aviso;
 * - com config, há botão e NENHUM campo de token;
 * - CANCEL não chama o servidor;
 * - coexistência + code → POST com modo "coexistencia";
 * - mensagem de origem estranha é ignorada.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
    delete: vi.fn(),
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/connections/ChannelAiAccess", () => ({ ChannelAiAccess: () => null }));

import { toast } from "sonner";
import { CanalOficialClient } from "@/components/connections/CanalOficialClient";

function estado(over: Record<string, unknown> = {}) {
  return {
    data: {
      connected: false,
      hasToken: false,
      phoneNumberId: null,
      wabaId: null,
      endpoint: null,
      displayName: null,
      phoneNumber: null,
      status: null,
      webhook: null,
      webhookRegistro: null,
      registro: null,
      adminMetaEm: null,
      cadastroIncorporado: { appId: "123", configId: "cfg-9", graphVersion: "v22.0" },
      ...over,
    },
  };
}

let loginCb: ((r: { authResponse?: { code?: string } | null }) => void) | null = null;
const loginMock = vi.fn((cb: typeof loginCb, _opts?: Record<string, unknown>) => {
  loginCb = cb;
});

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CanalOficialClient />
    </QueryClientProvider>,
  );
}

function postar(data: unknown, origin = "https://www.facebook.com") {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data), origin }));
  });
}

function chamadasAoSignup() {
  return postMock.mock.calls.filter((c) => String(c[0]).includes("embedded-signup"));
}

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  loginMock.mockClear();
  loginCb = null;
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  window.FB = { init: vi.fn(), login: loginMock as never };
});
afterEach(() => {
  cleanup();
  delete window.FB;
});

describe("canal oficial — botão da janela da Meta", () => {
  it("sem config da instalação: aviso e nenhum botão", async () => {
    getMock.mockResolvedValue(estado({ cadastroIncorporado: null }));
    montar();
    expect(
      await screen.findByText(/O administrador da instalação ainda não configurou a conexão com a Meta/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Conectar com a Meta/ })).toBeNull();
  });

  it("platform admin sem config vê o link para /admin/meta", async () => {
    getMock.mockResolvedValue(estado({ cadastroIncorporado: null, adminMetaEm: "/admin/meta" }));
    montar();
    const link = await screen.findByRole("link", { name: /Admin › API Oficial/ });
    expect(link.getAttribute("href")).toBe("/admin/meta");
  });

  it("com config: botão e nenhum campo de token", async () => {
    getMock.mockResolvedValue(estado());
    const { container } = montar();
    expect(await screen.findByRole("button", { name: /Conectar com a Meta/ })).toBeTruthy();
    expect(screen.queryByLabelText(/Token de acesso/)).toBeNull();
    expect(container.querySelector('input[type="password"]')).toBeNull();
  });

  it("CANCEL: 'Conexão cancelada' e nada vai ao servidor", async () => {
    getMock.mockResolvedValue(estado());
    montar();
    fireEvent.click(await screen.findByRole("button", { name: /Conectar com a Meta/ }));
    await waitFor(() => expect(loginMock).toHaveBeenCalled());
    postar({ type: "WA_EMBEDDED_SIGNUP", event: "CANCEL", data: { current_step: "x" } });
    act(() => loginCb?.({ authResponse: { code: "abc" } }));
    expect(await screen.findByText(/Conexão cancelada/)).toBeTruthy();
    expect(chamadasAoSignup()).toHaveLength(0);
  });

  it("FB.login sem code: cancelado, nada vai ao servidor", async () => {
    getMock.mockResolvedValue(estado());
    montar();
    fireEvent.click(await screen.findByRole("button", { name: /Conectar com a Meta/ }));
    await waitFor(() => expect(loginMock).toHaveBeenCalled());
    postar({ type: "WA_EMBEDDED_SIGNUP", event: "FINISH", data: { phone_number_id: "p", waba_id: "w" } });
    act(() => loginCb?.({ authResponse: null }));
    expect(await screen.findByText(/Conexão cancelada/)).toBeTruthy();
    expect(chamadasAoSignup()).toHaveLength(0);
  });

  it("coexistência + code → POST com modo coexistencia e as opções da Meta", async () => {
    getMock.mockResolvedValue(estado());
    postMock.mockResolvedValue({ data: { connected: true, displayName: "Loja", phoneNumber: "+55" } });
    montar();
    fireEvent.click(await screen.findByRole("button", { name: /Conectar com a Meta/ }));
    await waitFor(() => expect(loginMock).toHaveBeenCalled());
    const opts = loginMock.mock.calls[0]![1] as unknown as Record<string, unknown>;
    expect(opts).toMatchObject({
      config_id: "cfg-9",
      response_type: "code",
      override_default_response_type: true,
      extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
    });
    postar({
      type: "WA_EMBEDDED_SIGNUP",
      event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
      data: { phone_number_id: "111", waba_id: "222" },
    });
    expect(chamadasAoSignup()).toHaveLength(0); // ainda sem code
    act(() => loginCb?.({ authResponse: { code: "codigo-1" } }));
    await waitFor(() => expect(chamadasAoSignup()).toHaveLength(1));
    expect(chamadasAoSignup()[0]![1]).toEqual({
      code: "codigo-1",
      phone_number_id: "111",
      waba_id: "222",
      modo: "coexistencia",
    });
  });

  it("mensagem de origem estranha é ignorada", async () => {
    getMock.mockResolvedValue(estado());
    postMock.mockResolvedValue({ data: { connected: true, displayName: "Loja", phoneNumber: null } });
    montar();
    fireEvent.click(await screen.findByRole("button", { name: /Conectar com a Meta/ }));
    await waitFor(() => expect(loginMock).toHaveBeenCalled());
    postar(
      { type: "WA_EMBEDDED_SIGNUP", event: "FINISH", data: { phone_number_id: "1", waba_id: "2" } },
      "https://evil.example",
    );
    act(() => loginCb?.({ authResponse: { code: "c" } }));
    await new Promise((r) => setTimeout(r, 20));
    expect(chamadasAoSignup()).toHaveLength(0);
  });

  it("embedded-signup com registro recusado e não salvo: mostra o erro, não sucesso", async () => {
    getMock.mockResolvedValue(estado());
    postMock.mockResolvedValue({
      data: {
        connected: true,
        displayName: "Loja",
        phoneNumber: null,
        registro: { registrado: false, erro: "PIN incorreto", naoSalvo: true },
      },
    });
    montar();
    fireEvent.click(await screen.findByRole("button", { name: /Conectar com a Meta/ }));
    await waitFor(() => expect(loginMock).toHaveBeenCalled());
    postar({ type: "WA_EMBEDDED_SIGNUP", event: "FINISH", data: { phone_number_id: "1", waba_id: "2" } });
    act(() => loginCb?.({ authResponse: { code: "c" } }));
    expect(await screen.findByText(/PIN incorreto.*gravar o resultado/)).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("code sem ids da janela: depois do limite, destrava e avisa", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      getMock.mockResolvedValue(estado());
      montar();
      fireEvent.click(await screen.findByRole("button", { name: /Conectar com a Meta/ }));
      await waitFor(() => expect(loginMock).toHaveBeenCalled());
      act(() => loginCb?.({ authResponse: { code: "c" } }));
      expect(screen.getByRole("button", { name: /Aguardando a janela/ })).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(15_000);
      });
      expect(await screen.findByText(/não informou o número/)).toBeTruthy();
      expect((screen.getByRole("button", { name: /Conectar com a Meta/ }) as HTMLButtonElement).disabled).toBe(false);
      expect(chamadasAoSignup()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("canal oficial — tentar de novo o registro do número", () => {
  const conectado = () =>
    estado({
      connected: true,
      registro: { modo: "novo", erro: "PIN já definido", em: null, temPin: true },
    });

  it("recusa + naoSalvo: erro com o motivo e o aviso de não gravado", async () => {
    getMock.mockResolvedValue(conectado());
    postMock.mockResolvedValue({ data: { registrado: false, erro: "ainda no app", naoSalvo: true } });
    montar();
    fireEvent.click(await screen.findByRole("button", { name: /Tentar de novo/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const msg = String(vi.mocked(toast.error).mock.calls.at(-1)![0]);
    expect(msg).toMatch(/ainda no app/);
    expect(msg).toMatch(/Não foi possível gravar o resultado/);
  });

  it("sucesso: aviso de registrado e o PIN revelado some", async () => {
    getMock.mockResolvedValue(conectado());
    postMock.mockImplementation(async (url: string) =>
      url.endsWith("/pin") ? { data: { pin: "123456" } } : { data: { registrado: true, erro: null } },
    );
    montar();
    fireEvent.click(await screen.findByRole("button", { name: /Ver PIN/ }));
    expect(await screen.findByText("123456")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Tentar de novo/ }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Número registrado na Meta."));
    await waitFor(() => expect(screen.queryByText("123456")).toBeNull());
  });
});

describe("facebook-sdk — carga que nunca termina", () => {
  it("rejeita depois do limite quando fbAsyncInit não dispara", async () => {
    vi.useFakeTimers();
    try {
      vi.resetModules();
      delete window.FB;
      const { carregarFacebookSdk, CARGA_DO_SDK_MS } = await import("@/components/connections/meta/facebook-sdk");
      const p = carregarFacebookSdk("1", "v22.0");
      const pego = p.catch((e: Error) => e);
      vi.advanceTimersByTime(CARGA_DO_SDK_MS);
      expect(await pego).toBeInstanceOf(Error);
    } finally {
      vi.useRealTimers();
    }
  });
});
