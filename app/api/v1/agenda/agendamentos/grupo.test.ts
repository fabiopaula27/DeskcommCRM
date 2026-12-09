/**
 * Reunião em grupo na CRIAÇÃO: a principal nasce pelo fluxo de sempre e só
 * depois `fn_calendar_meeting_group_create` liga as extras. Mede-se a chamada
 * (org e ator do ctx), a resposta, a auditoria e — o que mais importa — que a
 * recusa da função cancela a principal em vez de deixá-la órfã.
 */
import { beforeEach, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  audit: vi.fn(),
  rpc: vi.fn(),
  contatosValidos: [] as string[],
  usuariosValidos: [] as string[],
  chamadas: [] as string[],
  cancelaFalha: false,
}));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: deps.rpc,
    from: (tabela: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        in: (_c: string, ids: string[]) => {
          const vivos = tabela === "contacts" ? deps.contatosValidos : deps.usuariosValidos;
          return Promise.resolve({ data: ids.filter((id) => vivos.includes(id)).map((id) => ({ id, user_id: id })), error: null });
        },
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/agenda/consulta", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  horariosLivresDaOrg: vi.fn(async () => ({
    ok: true,
    publicouHorarios: true,
    fusoDaRegra: "America/Sao_Paulo",
    slots: [{ inicio: new Date("2026-09-21T13:00:00.000Z"), fim: new Date("2026-09-21T13:30:00.000Z") }],
  })),
  coletaOQueOcupa: vi.fn(async () => ({ ok: true, ocupados: [] })),
}));

import { marcarAgendamentoHandler } from "./_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const ORG = "00000000-0000-4000-8000-000000000001";
const DONO = "00000000-0000-4000-8000-0000000000aa";
const TIPO = "00000000-0000-4000-8000-0000000000dd";
const PRINCIPAL = "00000000-0000-4000-8000-0000000000ee";
const C1 = "00000000-0000-4000-8000-0000000000c1";
const C2 = "00000000-0000-4000-8000-0000000000c2";
const U1 = "00000000-0000-4000-8000-0000000000b1";
const INICIO = "2026-09-21T13:00:00.000Z";

const criado = {
  id: PRINCIPAL,
  starts_at: INICIO,
  ends_at: "2026-09-21T13:30:00.000Z",
  status: "confirmed",
  time_zone: "America/Sao_Paulo",
  revision: 1,
  meeting_state: "none",
  meeting_url: null,
};

function sb(serviço = false) {
  const tipo = {
    id: TIPO, name: "Reunião", is_active: true, duration_minutes: 30, default_owner_user_id: DONO,
    requires_confirmation: false, location_kind: "google_meet", location_details: null, service_enabled: serviço,
  };
  const linhaDaPrincipal = {
    id: PRINCIPAL, revision: 1, owner_user_id: DONO, contact_id: null, event_type_id: TIPO,
    status: "confirmed", time_zone: "America/Sao_Paulo", service_occurrence_id: null, service_block: false,
  };
  return {
    from(tabela: string) {
      const q = {
        select: () => q, eq: () => q, is: () => q, order: () => q, limit: () => q, in: () => q,
        maybeSingle: async () => ({
          data: tabela === "calendar_event_types" ? tipo : tabela === "calendar_appointments" ? linhaDaPrincipal : null,
          error: null,
        }),
        single: async () => ({ data: criado, error: null }),
        insert: () => {
          deps.chamadas.push(`inserir:${tabela}`);
          return q;
        },
        update: () => q, delete: () => q,
      };
      return q;
    },
    rpc: async (nome: string, args: Record<string, unknown>) => {
      deps.chamadas.push(`rpc:${nome}`);
      if (nome === "fn_appointment_change") {
        deps.chamadas.push(`patch:${JSON.stringify(args.p_patch)}`);
        if (deps.cancelaFalha) return { data: null, error: { code: "XX000", message: "boom" } };
        return { data: { ...linhaDaPrincipal, status: "cancelled" }, error: null };
      }
      return { data: true, error: null };
    },
  } as unknown as SupabaseClient;
}

const ctx = { organization_id: ORG, requestId: "req-g", actor: { type: "user", id: DONO, role: "admin" } } as unknown as HandlerCtx;
const pedido = { event_type_id: TIPO, starts_at: INICIO };

beforeEach(() => {
  deps.audit.mockReset();
  deps.rpc.mockReset();
  deps.contatosValidos = [C1, C2];
  deps.usuariosValidos = [U1];
  deps.chamadas.length = 0;
  deps.cancelaFalha = false;
});

it("sem extras: resposta de sempre + meeting_group_id null, e a função nem é chamada", async () => {
  const r = await marcarAgendamentoHandler(sb(), ctx, pedido);
  expect(r).toEqual({ ...criado, meeting_group_id: null, group_appointment_ids: [] });
  expect(deps.rpc).not.toHaveBeenCalled();
});

it("com 2 contatos e 1 usuário: chama a função com org e ator do ctx e devolve 3 ids", async () => {
  deps.rpc.mockResolvedValue({ data: { group_id: "g-1", appointment_ids: [PRINCIPAL, "x2", "x3"] }, error: null });
  const r = await marcarAgendamentoHandler(sb(), ctx, { ...pedido, extra_contact_ids: [C1, C2], team_user_ids: [U1] });
  expect(deps.rpc).toHaveBeenCalledWith("fn_calendar_meeting_group_create", {
    p_org: ORG, p_actor: DONO, p_primary: PRINCIPAL, p_extra_contacts: [C1, C2], p_users: [U1],
  });
  expect(r).toMatchObject({ id: PRINCIPAL, meeting_group_id: "g-1", group_appointment_ids: [PRINCIPAL, "x2", "x3"] });
  expect(deps.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "agenda.grupo_criado", resourceId: "g-1", organizationId: ORG }));
});

it("contato fora da org (ou anonimizado) → 422 ANTES de criar a principal", async () => {
  deps.contatosValidos = [C1];
  await expect(marcarAgendamentoHandler(sb(), ctx, { ...pedido, extra_contact_ids: [C1, C2] })).rejects.toMatchObject({
    status: 422, code: "validation_failed",
  });
  expect(deps.chamadas).not.toContain("inserir:calendar_appointments");
  expect(deps.rpc).not.toHaveBeenCalled();
});

it("usuário que não é membro ativo → 422 sem nada criado", async () => {
  deps.usuariosValidos = [];
  await expect(marcarAgendamentoHandler(sb(), ctx, { ...pedido, team_user_ids: [U1] })).rejects.toMatchObject({ status: 422 });
  expect(deps.chamadas).not.toContain("inserir:calendar_appointments");
});

it("contato repetido → 422 sem nada criado", async () => {
  await expect(marcarAgendamentoHandler(sb(), ctx, { ...pedido, extra_contact_ids: [C1, C1] })).rejects.toMatchObject({ status: 422 });
  expect(deps.chamadas).not.toContain("inserir:calendar_appointments");
});

it("recusa da função depois de criar → cancela pelo caminho NORMAL (fn_appointment_change + audit) e 422", async () => {
  deps.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "meeting_group_invalid" } });
  await expect(marcarAgendamentoHandler(sb(), ctx, { ...pedido, extra_contact_ids: [C1] })).rejects.toMatchObject({
    status: 422, code: "validation_failed",
  });
  expect(deps.chamadas).toContain(`patch:${JSON.stringify({ status: "cancelled", cancellation_reason: "grupo_invalido" })}`);
  expect(deps.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "agenda.appointment_cancelled", resourceId: PRINCIPAL }));
  expect(deps.audit).not.toHaveBeenCalledWith(expect.objectContaining({ action: "agenda.grupo_criado" }));
});

it("função devolve sucesso sem ids → tratado como recusa (cancela e 422)", async () => {
  deps.rpc.mockResolvedValue({ data: { group_id: "g-1" }, error: null });
  await expect(marcarAgendamentoHandler(sb(), ctx, { ...pedido, extra_contact_ids: [C1] })).rejects.toMatchObject({ status: 422 });
  expect(deps.chamadas).toContain("rpc:fn_appointment_change");
});

it("se nem o cancelamento compensatório passa → 500 internal_error", async () => {
  deps.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "meeting_group_invalid" } });
  deps.cancelaFalha = true;
  await expect(marcarAgendamentoHandler(sb(), ctx, { ...pedido, extra_contact_ids: [C1] })).rejects.toMatchObject({
    status: 500, code: "internal_error",
  });
});

it("token/IA pedindo grupo → 422 antes de qualquer escrita", async () => {
  const ia = { ...ctx, actor: { type: "ai_agent", id: "run", role: "agent" } } as unknown as HandlerCtx;
  await expect(marcarAgendamentoHandler(sb(), ia, { ...pedido, extra_contact_ids: [C1] })).rejects.toMatchObject({ status: 422 });
  expect(deps.rpc).not.toHaveBeenCalled();
});

it("tipo de serviço com grupo → 422", async () => {
  await expect(marcarAgendamentoHandler(sb(true), ctx, { ...pedido, team_user_ids: [U1] })).rejects.toMatchObject({ status: 422 });
});
