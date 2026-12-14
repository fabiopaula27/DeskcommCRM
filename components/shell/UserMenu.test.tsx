/**
 * O botão do usuário, no topo direito, mostra o LOGO DA ORGANIZAÇÃO ativa
 * (o enviado em Configurações › Marca) em vez das iniciais da pessoa.
 *
 * A fonte é `activeOrg.marca.logoUrl` — a camada da ORGANIZAÇÃO, a mesma que o
 * menu lateral lê antes de cair no logo da instalação. Aqui NÃO há queda para o
 * logo da instalação: organização sem logo próprio mostra o avatar/iniciais.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cenario = vi.hoisted(() => ({
  avatar_url: null as string | null,
  activeOrg: null as null | {
    name: string;
    marca?: { nome?: string; logoUrl?: string | null };
  },
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({
    full_name: "Maria Rosa",
    email: "maria@exemplo.invalid",
    avatar_url: cenario.avatar_url,
    is_platform_admin: false,
  }),
  useAuth: () => ({ signOut: vi.fn(), activeOrg: cenario.activeOrg }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));
vi.mock("@/components/shell/SeletorDeIdioma", () => ({ SeletorDeIdioma: () => null }));

import { UserMenu } from "./UserMenu";

beforeEach(() => {
  cenario.avatar_url = null;
  cenario.activeOrg = null;
});
afterEach(cleanup);

const botao = () => screen.getByRole("button", { name: /menu do usuário/i });

describe("logo da organização no botão do usuário", () => {
  it("com logo: mostra a imagem com o nome da organização e mantém o aria-label", () => {
    cenario.activeOrg = { name: "Clínica Sol", marca: { logoUrl: "https://cdn.exemplo.invalid/logo.png" } };
    render(<UserMenu />);

    const img = screen.getByRole("img", { name: "Clínica Sol" });
    expect(img).toHaveAttribute("src", "https://cdn.exemplo.invalid/logo.png");
    expect(img.className).toContain("object-contain");
    expect(botao()).toHaveAccessibleName("Menu do usuário: MR — Clínica Sol");
    expect(screen.queryByText("MR")).toBeNull();
  });

  it("o nome da marca da organização tem precedência sobre o nome cadastrado", () => {
    cenario.activeOrg = { name: "Razão Ltda", marca: { nome: "Clínica Sol", logoUrl: "https://cdn.exemplo.invalid/l.png" } };
    render(<UserMenu />);
    expect(screen.getByRole("img", { name: "Clínica Sol" })).toBeInTheDocument();
  });

  it("sem logo: mostra as iniciais como antes", () => {
    cenario.activeOrg = { name: "Clínica Sol", marca: {} };
    render(<UserMenu />);
    expect(screen.getByText("MR")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Clínica Sol" })).toBeNull();
  });

  it("sem organização ativa: mostra as iniciais", () => {
    render(<UserMenu />);
    expect(screen.getByText("MR")).toBeInTheDocument();
  });

  it("logo vazio é ausência de logo", () => {
    cenario.activeOrg = { name: "Clínica Sol", marca: { logoUrl: "" } };
    render(<UserMenu />);
    expect(screen.getByText("MR")).toBeInTheDocument();
  });

  it("logo que não carrega volta para as iniciais", () => {
    cenario.activeOrg = { name: "Clínica Sol", marca: { logoUrl: "https://cdn.exemplo.invalid/quebrado.png" } };
    render(<UserMenu />);

    fireEvent.error(screen.getByRole("img", { name: "Clínica Sol" }));

    expect(screen.queryByRole("img", { name: "Clínica Sol" })).toBeNull();
    expect(screen.getByText("MR")).toBeInTheDocument();
  });

  it("clicar no botão com logo abre o mesmo menu do usuário", async () => {
    cenario.activeOrg = { name: "Clínica Sol", marca: { logoUrl: "https://cdn.exemplo.invalid/logo.png" } };
    render(<UserMenu />);

    await userEvent.setup().click(botao());

    expect(await screen.findByText("maria@exemplo.invalid")).toBeInTheDocument();
    expect(screen.getByText("Sair")).toBeInTheDocument();
  });
});
