/**
 * O "Salvar" da Organização não grava a logo: ela tem rota própria de upload
 * (`/api/v1/organizacao/logo`). Se o form ainda mandasse `logo_url`, clicar em
 * Salvar depois do upload sobrescreveria a logo nova com o valor da carga da tela.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TenantForm } from "@/app/app/settings/tenant/_form";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import type { TenantInput } from "@/lib/schemas/settings";

vi.mock("@/app/actions/settings/updateTenant", () => ({
  updateTenant: vi.fn(async () => ({ ok: true })),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const BASE: TenantInput = {
  display_name: "Empresa",
  legal_name: "Empresa Ltda",
  cnpj: null,
  timezone: "America/Sao_Paulo",
  locale: "pt-BR",
  currency: "BRL",
  media_retention_days: 365,
  media_retention_enforced: true,
  dpo_email: null,
  privacy_policy_url: null,
  logo_url: "https://ex.invalido/antiga.png",
};

afterEach(cleanup);

describe("TenantForm — a logo não viaja no Salvar", () => {
  it("o Salvar não envia `logo_url`", async () => {
    const onSave = vi.fn(async () => ({ ok: true as const }));
    render(
      <IdiomaProvider locale="pt-BR">
        <TenantForm initial={BASE} onSave={onSave} />
      </IdiomaProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).not.toHaveProperty("logo_url");
  });

  it("não há mais campo de URL da logo para colar", () => {
    render(
      <IdiomaProvider locale="pt-BR">
        <TenantForm initial={BASE} />
      </IdiomaProvider>,
    );
    expect(document.querySelector("#logo_url")).toBeNull();
  });
});
