import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NewProposalClient } from "./_client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

describe("NewProposalClient", () => {
  it("não renderiza o parcelamento: ele mora no fim do editor", () => {
    render(<NewProposalClient initialLeads={[]} />);
    expect(screen.getByText("Nova Proposta Comercial")).toBeInTheDocument();
    expect(screen.queryByText("Parcelar")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
});
