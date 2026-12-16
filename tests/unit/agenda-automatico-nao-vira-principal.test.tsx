/**
 * No editor de tipo da agenda, "Automático" é uma ESCOLHA, não ausência: a
 * conexão principal não pode ocupar o seletor de canal do lembrete.
 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { TiposDeAgendamentoClient, type TipoRow } from "@/app/app/settings/tenant/agenda/_client";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/components/agenda/AgendasConectadas", () => ({ AgendasConectadas: () => null }));
vi.mock("@/components/agenda/PrazosDePresenca", () => ({ PrazosDePresenca: () => null }));
vi.mock("@/components/agenda/ClientePelaAgenda", () => ({ ClientePelaAgenda: () => null }));
vi.mock("@/components/agenda/DiasBloqueados", () => ({ DiasBloqueados: () => null }));

const ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const TIPO: TipoRow = {
  id: ID,
  name: "Atendimento",
  slug: "atendimento",
  description: null,
  category: "consulta",
  duration_minutes: 60,
  location_kind: "in_person",
  location_details: null,
  default_owner_user_id: "user-1",
  requires_confirmation: false,
  is_active: true,
  default_price_cents: null,
  reminder_enabled: true,
  reminder_channel_session_id: null,
  reminder_minutes_before: 1440,
  reminder_extra_offsets_minutes: [],
  reminder_body: null,
  reminder_bodies: null,
};

afterEach(() => cleanup());

it("Automático salvo continua Automático, mesmo havendo uma conexão principal", async () => {
  render(
    <TiposDeAgendamentoClient
      tiposIniciais={[TIPO]}
      canais={[
        { id: "c1", nome: "Comum" },
        { id: "c2", nome: "Matriz", isPrincipal: true } as never,
      ]}
      pessoas={[{ id: "user-1", papel: "admin", nome: "Secretária" }]}
      podeEditar
      usuarioAtualId="user-1"
      podeConfigurarGoogle={false}
      clientePelaAgendaLigado={false}
      colegasPodemMexerNaAgendaLigado
      podeMudarAgendaDosColegas={false}
      podeLigarClientePelaAgenda={false}
      meetAbertoLigado={false}
      podeMudarMeetAberto={false}
    />,
  );
  await userEvent.click(screen.getByTestId(`editar-${ID}`));
  expect(screen.getByTestId(`editar-lembrete-canal-${ID}`)).toHaveValue("");
});
