import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const sessoes = vi.hoisted(() => ({ lista: [] as unknown[] }));
vi.mock("@/hooks/channels/useChannelSessions", async (orig) => ({
  ...(await orig<object>()),
  useChannelSessions: () => ({ data: sessoes.lista, isLoading: false }),
}));

import { CanaisNoTopo } from "./CanaisNoTopo";

const s = (o: Record<string, unknown>) => ({
  id: crypto.randomUUID(), waha_session_name: null, phone_number: null, status_reason: null,
  last_health_check_at: null, last_status_change_at: null, daily_message_limit: 0, is_warmup_complete: true,
  created_at: "2026-12-01", metadata: null, display_name: null, ...o,
});

describe("canais no topo", () => {
  it("um ícone por canal, com conectado/desconectado no texto e link para Conexões", () => {
    sessoes.lista = [
      s({ provider: "evolution", display_name: "WhatsApp Extra", status: "FAILED" }),
      s({ provider: "waha", display_name: "Comercial", status: "WORKING" }),
      s({ provider: "meta_social", display_name: "Página", status: "WORKING", metadata: { social_platform: "instagram" } }),
    ];
    render(<CanaisNoTopo />);
    expect(screen.getByLabelText("WhatsApp Extra: desconectado")).toBeTruthy();
    expect(screen.getByLabelText("Comercial: conectado")).toBeTruthy();
    expect(screen.getByLabelText("Página: conectado")).toBeTruthy();
    expect(screen.getByLabelText("Comercial: conectado").closest("a")).toHaveAttribute("href", "/app/connections");
  });

  it("sem canais não desenha nada", () => {
    sessoes.lista = [];
    const { container } = render(<CanaisNoTopo />);
    expect(container.firstChild).toBeNull();
  });
});
