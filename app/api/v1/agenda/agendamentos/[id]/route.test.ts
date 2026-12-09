/**
 * Reunião em grupo: remarcar e cancelar por QUALQUER linha aplica a todas, numa
 * chamada só (`fn_calendar_meeting_group_change`), e cada linha fecha o próprio
 * laço (evento + auditoria). Linha sem grupo segue pelo `fn_appointment_change`.
 */
import { beforeEach, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ audit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/agenda/consulta", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  horariosLivresDaOrg: vi.fn(async () => ({ ok: true, publicouHorarios: true, fusoDaRegra: "America/Sao_Paulo", slots: [] })),
  coletaOQueOcupa: vi.fn(async () => ({ ok: true, ocupados: [] })),
}));

import { alterarAgendamentoHandler, cancelarAgendamentoHandler } from "../_handler";
import { horariosLivresDaOrg } from "@/lib/agenda/consulta";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ENTIDADE_DO_AGENDAMENTO } from "@/lib/agenda/tipos";
import type { SupabaseClient } from "@supabase/supabase-js";

const ORG = "00000000-0000-4000-8000-000000000001";
const DONO = "00000000-0000-4000-8000-0000000000aa";
const TIPO = "00000000-0000-4000-8000-0000000000dd";
const PRINCIPAL = "00000000-0000-4000-8000-0000000000e1";
const EXTRA = "00000000-0000-4000-8000-0000000000e2";
const GRUPO = "00000000-0000-4000-8000-0000000000f1";
const NOVO = "2026-09-22T14:00:00.000Z";

const rpcs: { nome: string; args: Record<string, unknown> }[] = [];

function linha(id: string, extra: Partial<Record<string, unknown>> = {}) {
  return {
    id, revision: 3, event_type_id: TIPO, owner_user_id: DONO, contact_id: `c-${id}`,
    starts_at: "2026-09-21T13:00:00.000Z", ends_at: "2026-09-21T13:30:00.000Z",
    status: "confirmed", time_zone: "America/Sao_Paulo", service_occurrence_id: null,
    service_block: false, meeting_group_id: GRUPO, ...extra,
  };
}

function sb(atual: Record<string, unknown>) {
  return {
    from(tabela: string) {
      const q = {
        select: () => q, eq: () => q, neq: () => q, is: () => q, in: () => q, order: () => q, limit: () => q,
        lt: () => q, gt: () => q, not: () => q, insert: () => q, update: () => q,
        maybeSingle: async () => ({
          data:
            tabela === "calendar_appointments" ? atual
            : tabela === "calendar_meeting_groups" ? { primary_appointment_id: PRINCIPAL }
            : tabela === "calendar_event_types" ? { id: TIPO, name: "Reunião", duration_minutes: 30, slug: "r" }
            : null,
          error: null,
        }),
      };
      return q;
    },
    rpc: async (nome: string, args: Record<string, unknown>) => {
      rpcs.push({ nome, args });
      if (nome === "fn_calendar_meeting_group_change") {
        const outro = args.p_id === PRINCIPAL ? EXTRA : PRINCIPAL;
        const patch = args.p_group_patch as Record<string, unknown>;
        return {
          data: {
            row: { ...atual, ...(args.p_patch as object), revision: 4 },
            others: [{ previous_status: "confirmed", row: { ...linha(outro), ...patch, revision: 4 } }],
          },
          error: null,
        };
      }
      if (nome === "fn_appointment_change") return { data: { ...atual, ...(args.p_patch as object), revision: 4 }, error: null };
      return { data: true, error: null };
    },
  } as unknown as SupabaseClient;
}

const ctx = { organization_id: ORG, requestId: "req-t5", actor: { type: "user", id: DONO, role: "admin" } } as unknown as HandlerCtx;

beforeEach(() => {
  rpcs.length = 0;
  deps.audit.mockReset();
  vi.mocked(horariosLivresDaOrg).mockClear();
});

it("remarcar uma linha do grupo move todas para o mesmo horário", async () => {
  const r = await alterarAgendamentoHandler(sb(linha(EXTRA)), ctx, { id: EXTRA, starts_at: NOVO, notes: "só desta" });
  const chamada = rpcs.find((c) => c.nome === "fn_calendar_meeting_group_change");
  expect(chamada?.args).toMatchObject({ p_org: ORG, p_id: EXTRA, p_revision: 3 });
  expect(chamada?.args.p_patch).toMatchObject({ starts_at: NOVO, notes: "só desta" });
  // Só o horário viaja às outras linhas.
  expect(chamada?.args.p_group_patch).toEqual({ starts_at: NOVO, ends_at: "2026-09-22T14:30:00.000Z", time_zone: "America/Sao_Paulo" });
  expect(rpcs.some((c) => c.nome === "fn_appointment_change")).toBe(false);
  // A grade ignora a PRINCIPAL (ocupação do grupo), mesmo agindo pela extra.
  expect(vi.mocked(horariosLivresDaOrg).mock.calls[0]?.[2]).toMatchObject({ ignorarAgendamentoId: PRINCIPAL });
  // Cada linha fecha o próprio laço: evento e auditoria por compromisso.
  const eventos = rpcs.filter((c) => c.nome === "emit_event" && c.args.p_entity_kind === ENTIDADE_DO_AGENDAMENTO).map((c) => c.args.p_entity_id);
  expect(eventos.sort()).toEqual([EXTRA, PRINCIPAL].sort());
  const auditados = deps.audit.mock.calls.filter((c) => c[0].action === "agenda.appointment_rescheduled").map((c) => c[0].resourceId);
  expect(auditados.sort()).toEqual([EXTRA, PRINCIPAL].sort());
  expect(r).toMatchObject({ id: EXTRA, group_appointment_ids: [EXTRA, PRINCIPAL] });
});

it("cancelar pela linha extra cancela todas", async () => {
  const r = await cancelarAgendamentoHandler(sb(linha(EXTRA)), ctx, { id: EXTRA, reason: "cliente pediu" });
  const chamada = rpcs.find((c) => c.nome === "fn_calendar_meeting_group_change");
  const cancelamento = { status: "cancelled", cancellation_reason: "cliente pediu" };
  expect(chamada?.args).toMatchObject({ p_org: ORG, p_id: EXTRA, p_patch: cancelamento, p_group_patch: cancelamento });
  const auditados = deps.audit.mock.calls.filter((c) => c[0].action === "agenda.appointment_cancelled").map((c) => c[0].resourceId);
  expect(auditados.sort()).toEqual([EXTRA, PRINCIPAL].sort());
  expect(r).toMatchObject({ status: "cancelled", group_appointment_ids: [EXTRA, PRINCIPAL] });
});

it("linha sem grupo: comportamento atual (fn_appointment_change, uma linha)", async () => {
  const solta = linha(PRINCIPAL, { meeting_group_id: null });
  await alterarAgendamentoHandler(sb(solta), ctx, { id: PRINCIPAL, starts_at: NOVO });
  await cancelarAgendamentoHandler(sb(solta), ctx, { id: PRINCIPAL, reason: "x" });
  expect(rpcs.filter((c) => c.nome === "fn_appointment_change")).toHaveLength(2);
  expect(rpcs.some((c) => c.nome === "fn_calendar_meeting_group_change")).toBe(false);
  expect(vi.mocked(horariosLivresDaOrg).mock.calls[0]?.[2]).toMatchObject({ ignorarAgendamentoId: PRINCIPAL });
});

it("anotação numa linha do grupo NÃO mexe nas outras", async () => {
  await alterarAgendamentoHandler(sb(linha(EXTRA)), ctx, { id: EXTRA, notes: "só desta" });
  expect(rpcs.some((c) => c.nome === "fn_calendar_meeting_group_change")).toBe(false);
  expect(rpcs.filter((c) => c.nome === "fn_appointment_change")).toHaveLength(1);
});

it("grupo já cancelado → agenda_ja_cancelado, sem escrita", async () => {
  await expect(
    alterarAgendamentoHandler(sb(linha(EXTRA, { status: "cancelled" })), ctx, { id: EXTRA, starts_at: NOVO }),
  ).rejects.toMatchObject({ status: 422, code: "agenda_ja_cancelado" });
  expect(rpcs.some((c) => c.nome.startsWith("fn_appointment_change") || c.nome === "fn_calendar_meeting_group_change")).toBe(false);
});
