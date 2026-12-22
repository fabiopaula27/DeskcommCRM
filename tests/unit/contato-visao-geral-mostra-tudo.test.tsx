/**
 * A VISÃO GERAL MOSTRA TUDO O QUE O "EDITAR CONTATO" EDITA.
 *
 * Pedido do dono do produto (2026-12-22): ninguém precisa abrir o Editar só
 * para LER um dado. Endereço (sete campos) e tipo de contato aparecem cada um
 * no seu rótulo, com "—" quando vazios — mesma grade dos demais.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ContactDetailClient } from "@/app/app/contacts/[id]/_client";
import type { Contact } from "@/lib/types/contacts";

const ORG = { orgId: "org-1", name: "Loja", role: "admin", cliente_pela_agenda: false };
const USER = { id: "u-1", is_platform_admin: false, support: null };

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ORG,
  useAuth: () => ({ user: USER, activeOrg: ORG }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/contacts/useContact", () => ({
  useContact: () => ({
    isLoading: false,
    isError: false,
    data: { data: contato },
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null }),
}));
vi.mock("@/components/contacts/TimelineView", () => ({ TimelineView: () => null }));
vi.mock("@/components/contacts/EditContactDialog", () => ({ EditContactDialog: () => null }));
vi.mock("@/components/contacts/AnonymizeDialog", () => ({ AnonymizeDialog: () => null }));
vi.mock("@/components/contacts/PropostasDeDado", () => ({ PropostasDeDado: () => null }));
vi.mock("@/components/kanban/ConversaNoDossie", () => ({ ConversaNoDossie: () => null }));
vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));

const BASE = {
  id: "c-1",
  organization_id: "org-1",
  name: "Joana Prado",
  display_name: "Joana",
  email: null,
  email_normalized: null,
  phone_number: null,
  cpf_hash: null,
  birthdate: null,
  is_blocked: false,
  is_personal: false,
  blocked_reason: null,
  is_anonymized: false,
  anonymized_at: null,
  is_merged_into: null,
  merged_at: null,
  consent: {},
  tags: [],
  source: "whatsapp",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-01-01T10:00:00.000Z",
  updated_at: "2026-01-01T10:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
  ai_opt_out: false,
} satisfies Contact;

let contato: Contact = BASE;



function abrir(extra: Partial<Contact>) {
  contato = { ...BASE, ...extra } as Contact;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ContactDetailClient contactId="c-1" />
    </QueryClientProvider>,
  );
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Joana");
}

function valorDe(rotulo: string): string | null {
  const dt = screen.queryByText(rotulo, { selector: "dt" });
  return dt?.nextElementSibling?.textContent ?? null;
}

const ROTULOS = ["Tipo de contato", "CEP", "UF", "Logradouro", "Número", "Complemento", "Bairro", "Cidade"];

describe("a visão geral do contato mostra todos os campos do Editar contato", () => {
  it("com endereço e tipo preenchidos, cada campo aparece no seu rótulo", () => {
    abrir({
      zip_code: "14400-000",
      state: "SP",
      street: "Rua das Flores",
      number: "120",
      complement: "Sala 3",
      district: "Centro",
      city: "Franca",
      contact_type: "fornecedor",
    } as Partial<Contact>);
    expect(valorDe("Tipo de contato")).toBe("Fornecedor");
    expect(valorDe("CEP")).toBe("14400-000");
    expect(valorDe("UF")).toBe("SP");
    expect(valorDe("Logradouro")).toBe("Rua das Flores");
    expect(valorDe("Número")).toBe("120");
    expect(valorDe("Complemento")).toBe("Sala 3");
    expect(valorDe("Bairro")).toBe("Centro");
    expect(valorDe("Cidade")).toBe("Franca");
  });

  it("vazios, os campos continuam visíveis com travessão e o tipo padrão é Cliente", () => {
    abrir({});
    for (const rotulo of ROTULOS.slice(1)) expect(valorDe(rotulo)).toBe("—");
    expect(valorDe("Tipo de contato")).toBe("Cliente");
  });
});
