import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), replace: vi.fn(), busca: new URLSearchParams() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: h.replace }), usePathname: () => "/app/settings/servicos", useSearchParams: () => h.busca }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/i18n/IdiomaProvider", () => ({ useIdioma: () => "pt-BR" }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: h.get, post: h.post } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

import { ServicosDoCliente } from "./_cliente";

const SERVICO = { id: "s-1", nome: "Pacote de tokens", descricao: null, preco_cents: 4990, currency: "BRL", cobranca: "unica", parcelas_max: 1, efeito: "tokens", tokens_quantidade: 1, organizacao_alvo: null, arquivado_em: null, created_at: "x" };
const CONTRATACAO = { id: "c-1", organization_id: "o", servico_id: "s-2", situacao: "ativa", cobranca: "mensal", efeito: "usuario_adicional", nome_snapshot: "Usuário extra", preco_cents_snapshot: 1000, tokens_snapshot: null, parcelas: 1, proximo_vencimento: "2027-01-29", cancelar_no_fim: true, entregue_em: null, created_at: "x" };
const dados = (o = {}) => ({ data: { servicos: [SERVICO], contratacoes: [CONTRATACAO], provedor_configurado: true, parcelas_disponiveis: false, exige_documento: false, ...o } });
const assign = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  h.busca = new URLSearchParams();
  h.get.mockResolvedValue(dados());
  h.post.mockResolvedValue({ data: { contratacao_id: "c-9", url: "https://pay/9" } });
  Object.defineProperty(window, "location", { value: { assign }, writable: true });
});

describe("menu Serviços do cliente", () => {
  it("botão Contratar envia Idempotency-Key e redireciona para a url", async () => {
    render(<ServicosDoCliente />);
    fireEvent.click(await screen.findByRole("button", { name: "Contratar" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://pay/9"));
    const [rota, corpo, opts] = h.post.mock.calls[0]!;
    expect(rota).toBe("/api/v1/cobranca/servicos/s-1/contratar");
    expect(corpo).toEqual({ parcelas: 1 });
    expect(opts.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("mensal cancelado mostra \"Continua ativo até\"", async () => {
    render(<ServicosDoCliente />);
    expect(await screen.findByText(/Continua ativo até/)).toBeInTheDocument();
  });

  it("sem provedor, o botão fica desabilitado com a explicação", async () => {
    h.get.mockResolvedValue(dados({ provedor_configurado: false }));
    render(<ServicosDoCliente />);
    expect(await screen.findByRole("button", { name: "Contratar" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("ainda não foi configurado");
  });

  it("na volta do provedor, sincroniza antes de ler", async () => {
    h.busca = new URLSearchParams("servico=c-1");
    render(<ServicosDoCliente />);
    await waitFor(() => expect(h.get).toHaveBeenCalled());
    expect(h.post).toHaveBeenCalledWith("/api/v1/cobranca/servicos/contratacoes/c-1/sincronizar", {});
    expect(h.replace).toHaveBeenCalledWith("/app/settings/servicos");
  });
});
