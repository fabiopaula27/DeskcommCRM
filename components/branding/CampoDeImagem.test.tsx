/**
 * O campo de imagem da Organização e do Perfil: envio imediato, prévia com a
 * URL que a rota devolveu, e recusa que preserva a prévia anterior.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/branding/ajuste-de-logo", () => ({
  ajustarLogo: vi.fn(async (arquivo: File) => ({ arquivo, recusar: false })),
}));

import { toast } from "sonner";

import { CampoDeImagem } from "@/components/branding/CampoDeImagem";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  refresh.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

function renderizar(urlAtual: string | null = "https://ex.invalido/antiga.png") {
  return render(
    <CampoDeImagem rotulo="Foto do perfil" rota="/api/v1/me/avatar" urlAtual={urlAtual} />,
  );
}

function escolher() {
  const input = screen.getByLabelText("Foto do perfil") as HTMLInputElement;
  const arquivo = new File([new Uint8Array([137, 80, 78, 71])], "f.png", { type: "image/png" });
  fireEvent.change(input, { target: { files: [arquivo] } });
  return arquivo;
}

describe("CampoDeImagem", () => {
  it("escolher um arquivo faz POST com o campo `arquivo` e a prévia mostra a URL devolvida", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: { url: "https://ex.invalido/nova.png" } }),
    });
    renderizar();
    const arquivo = escolher();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const [rota, init] = fetchMock.mock.calls[0]!;
    expect(rota).toBe("/api/v1/me/avatar");
    expect(init.method).toBe("POST");
    expect((init.body as FormData).get("arquivo")).toBe(arquivo);
    expect(screen.getByRole("img")).toHaveAttribute("src", "https://ex.invalido/nova.png");
    expect(refresh).toHaveBeenCalled();
  });

  it("422 mostra a mensagem da API e mantém a prévia antiga", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ error: { code: "validation_failed", message: "Só PNG ou JPEG." } }),
    });
    renderizar();
    escolher();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Só PNG ou JPEG."));
    expect(screen.getByRole("img")).toHaveAttribute("src", "https://ex.invalido/antiga.png");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("erro de rede no envio mostra aviso e mantém a prévia antiga", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    renderizar();
    escolher();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Não consegui salvar a imagem agora."));
    expect(screen.getByRole("img")).toHaveAttribute("src", "https://ex.invalido/antiga.png");
  });

  it("Remover faz DELETE na rota e limpa a prévia", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: { url: null } }) });
    renderizar();
    fireEvent.click(screen.getByRole("button", { name: "Remover" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/me/avatar", { method: "DELETE" });
    expect(screen.queryByRole("img")).toBeNull();
  });
});
