/**
 * "Creditar tokens" na aba Clientes de /admin/cobranca: milhões na tela, tokens
 * inteiros na rota, negativo para estorno, motivo obrigatório.
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ post: vi.fn(), refresh: vi.fn(), erro: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: h.erro } }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post } }));

import { CreditarTokens, quantidadeEmTokens } from "@/components/admin/cobranca/CreditarTokens";

const ID = "bbbbbbbb-0000-4000-8000-000000000001";
beforeEach(() => {
  vi.clearAllMocks();
  h.post.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

async function abrir(u: ReturnType<typeof userEvent.setup>) {
  render(<CreditarTokens tenantId={ID} empresa="Acme" saldo="1,2 mi" />);
  await u.click(screen.getByRole("button", { name: "Creditar tokens" }));
}

describe("quantidadeEmTokens", () => {
  it("milhões com vírgula, sinal para estorno, lixo e zero → null", () => {
    expect(quantidadeEmTokens("2,5")).toBe(2_500_000);
    expect(quantidadeEmTokens("-1")).toBe(-1_000_000);
    expect(quantidadeEmTokens("abc")).toBeNull();
    expect(quantidadeEmTokens("0")).toBeNull();
    expect(quantidadeEmTokens("")).toBeNull();
  });
});

describe("Creditar tokens", () => {
  it("mostra o saldo atual e manda tokens + motivo para a rota da empresa", async () => {
    const u = userEvent.setup();
    await abrir(u);
    expect(screen.getByText(/Saldo atual de extras: 1,2 mi/)).toBeTruthy();
    await u.type(screen.getByLabelText("Quantidade (em milhões de tokens)"), "2,5");
    await u.type(screen.getByLabelText("Motivo"), "Cortesia");
    await u.click(screen.getByRole("button", { name: "Creditar" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    expect(h.post).toHaveBeenCalledWith(`/api/v1/admin/tenants/${ID}/tokens`, { quantidade: 2_500_000, motivo: "Cortesia" });
    expect(h.refresh).toHaveBeenCalled();
  });
  it("estorno: quantidade negativa chega negativa", async () => {
    const u = userEvent.setup();
    await abrir(u);
    await u.type(screen.getByLabelText("Quantidade (em milhões de tokens)"), "-1");
    await u.type(screen.getByLabelText("Motivo"), "Estorno");
    await u.click(screen.getByRole("button", { name: "Creditar" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(expect.any(String), { quantidade: -1_000_000, motivo: "Estorno" }));
  });
  it("sem motivo não chega à rota", async () => {
    const u = userEvent.setup();
    await abrir(u);
    await u.type(screen.getByLabelText("Quantidade (em milhões de tokens)"), "1");
    await u.click(screen.getByRole("button", { name: "Creditar" }));
    expect(h.post).not.toHaveBeenCalled();
    expect(h.erro).toHaveBeenCalled();
  });
});
