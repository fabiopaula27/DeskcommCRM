import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";

import { enviarAgendadasVencidas, type DepsDoEnvio } from "./enviar-vencidas";
import { criarMensagemAgendadaSchema, instanteValido, tipoDoAnexo } from "./tipos";

type Linha = Record<string, unknown>;

/** Dublê mínimo do PostgREST: tabelas em memória, filtros eq/lte/not-in, update com CAS. */
function banco(tabelas: Record<string, Linha[]>) {
  const inseridos: Record<string, Linha[]> = {};
  function from(tabela: string) {
    const filtros: Array<(l: Linha) => boolean> = [];
    let patch: Linha | null = null;
    let limite = Infinity;
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), q),
      neq: (c: string, v: unknown) => (filtros.push((l) => l[c] !== v), q),
      lte: (c: string, v: string) => (filtros.push((l) => String(l[c]) <= v), q),
      like: (c: string, v: string) => {
        const re = new RegExp("^" + v.split("%").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
        filtros.push((l) => re.test(String(l[c] ?? "")));
        return q;
      },
      lt: (c: string, v: string) => (filtros.push((l) => l[c] != null && String(l[c]) < v), q),
      not: (c: string, _op: string, lista: string) => {
        const ids = lista.replace(/[()]/g, "").split(",");
        filtros.push((l) => !ids.includes(String(l[c])));
        return q;
      },
      order: () => q,
      limit: (n: number) => ((limite = n), q),
      update: (p: Linha) => ((patch = p), q),
      insert: async (l: Linha) => {
        (inseridos[tabela] ??= []).push(l);
        (tabelas[tabela] ??= []).push({ status: "open", ...l });
        return { error: null };
      },
      maybeSingle: async () => {
        const r = rodar();
        return { data: r[0] ?? null, error: null };
      },
      then: (res: (v: { data: Linha[]; error: null }) => unknown) => res({ data: rodar(), error: null }),
    };
    function rodar(): Linha[] {
      const alvo = (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l))).slice(0, limite);
      if (patch) for (const l of alvo) Object.assign(l, patch);
      return alvo;
    }
    return q;
  }
  return { admin: { from } as unknown as SupabaseClient, inseridos };
}

const ORG = "00000000-0000-4000-8000-000000000001";
const PARADA = "00000000-0000-4000-8000-000000000009";

function agendada(over: Linha = {}): Linha {
  return {
    id: "a1",
    organization_id: ORG,
    conversation_id: "c1",
    contact_id: "k1",
    created_by: "u1",
    body: "Oi, passando para lembrar",
    attachment_path: null,
    attachment_mime: null,
    attachment_size_bytes: null,
    send_at: "2026-12-30T10:00:00.000Z",
    status: "scheduled",
    ...over,
  };
}

function cenario(linhas: Linha[], enviar: DepsDoEnvio["enviar"]) {
  const tabelas = {
    organizations: [
      { id: ORG, status: "active" },
      { id: PARADA, status: "suspended" },
    ],
    scheduled_messages: linhas,
    conversations: [{ id: "c1", organization_id: ORG, channel_session_id: "s1" }],
  };
  const { admin, inseridos } = banco(tabelas);
  const espacar = vi.fn(async () => {});
  const deps: DepsDoEnvio = { admin, enviar, espacar, agora: () => new Date("2026-12-30T10:00:30.000Z") };
  return { deps, inseridos, espacar, tabelas };
}

describe("enviarAgendadasVencidas", () => {
  it("envia a vencida pela porta, com o autor humano, e marca enviada", async () => {
    const enviar = vi.fn(async () => ({ id: "m1", status: "sent" }));
    const linha = agendada();
    const { deps, espacar, inseridos } = cenario([linha], enviar);
    const r = await enviarAgendadasVencidas(deps, "req");
    expect(r).toEqual({ examinadas: 1, enviadas: 1, falhas: 0, interrompidas: 0 });
    expect(enviar).toHaveBeenCalledWith(ORG, "u1", { conversation_id: "c1", type: "text", body: linha.body }, "req:a1");
    expect(espacar).toHaveBeenCalledWith("s1");
    expect(linha.status).toBe("sent");
    expect(linha.sent_message_id).toBe("m1");
    expect(inseridos.agent_inbox_items).toBeUndefined();
  });

  it("não alcança a ainda não vencida nem a de org parada", async () => {
    const enviar = vi.fn(async () => ({ id: "m1", status: "sent" }));
    const futura = agendada({ id: "a2", send_at: "2026-12-30T11:00:00.000Z" });
    const parada = agendada({ id: "a3", organization_id: PARADA });
    const { deps } = cenario([futura, parada], enviar);
    const r = await enviarAgendadasVencidas(deps, "req");
    expect(r.examinadas).toBe(0);
    expect(enviar).not.toHaveBeenCalled();
  });

  it("uma linha sai no máximo uma vez: a segunda rodada não reenvia", async () => {
    const enviar = vi.fn(async () => ({ id: "m1", status: "sent" }));
    const { deps } = cenario([agendada()], enviar);
    await enviarAgendadasVencidas(deps, "r1");
    await enviarAgendadasVencidas(deps, "r2");
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it("anexo vai como mídia com o texto de legenda", async () => {
    const enviar = vi.fn(async () => ({ id: "m1", status: "queued" }));
    const linha = agendada({ attachment_path: `${ORG}/c1/out-x.pdf`, attachment_mime: "application/pdf", attachment_size_bytes: 10 });
    const { deps } = cenario([linha], enviar);
    await enviarAgendadasVencidas(deps, "req");
    expect(enviar.mock.calls[0]![2]).toMatchObject({ type: "document", media_storage_path: `${ORG}/c1/out-x.pdf`, body: linha.body });
    expect(linha.status).toBe("sent");
  });

  it("contato bloqueado (a porta recusa): falhou com o motivo + aviso na Central, sem retentativa", async () => {
    const enviar = vi.fn(async () => {
      throw new ApiError(403, "forbidden", undefined, "", "Contato bloqueou o atendimento.");
    });
    const linha = agendada();
    const { deps, inseridos } = cenario([linha], enviar);
    const r = await enviarAgendadasVencidas(deps, "req");
    expect(r.falhas).toBe(1);
    expect(linha.status).toBe("failed");
    expect(linha.error).toBe("Contato bloqueou o atendimento.");
    expect(inseridos.agent_inbox_items).toHaveLength(1);
    expect(inseridos.agent_inbox_items![0]).toMatchObject({ kind: "scheduled_message_failed", ref_kind: "conversation", ref_id: "c1" });
    await enviarAgendadasVencidas(deps, "req2");
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it("mensagem que volta failed do canal também vira falhou", async () => {
    const enviar = vi.fn(async () => ({ id: "m1", status: "failed", error_message: "session_not_working" }));
    const linha = agendada();
    const { deps } = cenario([linha], enviar);
    await enviarAgendadasVencidas(deps, "req");
    expect(linha.status).toBe("failed");
    expect(linha.error).toBe("session_not_working");
  });

  it("org suspensa no meio da rodada: a linha volta a agendada, sem aviso", async () => {
    const enviar = vi.fn(async () => {
      throw new OrgNaoOperanteError(ORG, "suspended");
    });
    const linha = agendada();
    const { deps, inseridos } = cenario([linha], enviar);
    await enviarAgendadasVencidas(deps, "req");
    expect(linha.status).toBe("scheduled");
    expect(inseridos.agent_inbox_items).toBeUndefined();
  });

  it("presa em sending há mais de 10 min: falhou com 'envio interrompido' + aviso, nunca reenvia", async () => {
    const enviar = vi.fn(async () => ({ id: "m1", status: "sent" }));
    const presa = agendada({ id: "a9", status: "sending", attempted_at: "2026-12-30T09:45:00.000Z" });
    const recente = agendada({ id: "a8", status: "sending", attempted_at: "2026-12-30T09:55:00.000Z" });
    const { deps, inseridos } = cenario([presa, recente], enviar);
    const r = await enviarAgendadasVencidas(deps, "req");
    expect(r.interrompidas).toBe(1);
    expect(presa.status).toBe("failed");
    expect(presa.error).toBe("envio interrompido");
    expect(recente.status).toBe("sending");
    expect(enviar).not.toHaveBeenCalled();
    expect(inseridos.agent_inbox_items).toHaveLength(1);
    expect(inseridos.agent_inbox_items![0]).toMatchObject({ kind: "scheduled_message_failed", ref_id: "c1" });
  });

  it("envio lento que a varredura fechou como interrompido: o sucesso VENCE e o aviso é resolvido", async () => {
    const linha = agendada();
    let tabelasRef: Record<string, Linha[]> = {};
    const enviar = vi.fn(async () => {
      // Durante o envio lento, outra rodada fechou a linha como presa e abriu o aviso.
      linha.status = "failed";
      linha.error = "envio interrompido";
      (tabelasRef.agent_inbox_items ??= []).push({
        status: "open",
        organization_id: ORG,
        kind: "scheduled_message_failed",
        ref_id: "c1",
        body: `Motivo: envio interrompido. (ref. ${String(linha.id)})`,
      });
      return { id: "m1", status: "sent" };
    });
    const { deps, tabelas } = cenario([linha], enviar);
    tabelasRef = tabelas as unknown as Record<string, Linha[]>;
    const r = await enviarAgendadasVencidas(deps, "req");
    expect(r.enviadas).toBe(1);
    expect(linha.status).toBe("sent");
    expect(linha.sent_message_id).toBe("m1");
    expect(linha.error).toBeNull();
    expect(tabelasRef.agent_inbox_items![0]!.status).toBe("resolved");
  });

  it("autor removido: falhou sem chamar a porta", async () => {
    const enviar = vi.fn(async () => ({ id: "m1", status: "sent" }));
    const linha = agendada({ created_by: null });
    const { deps } = cenario([linha], enviar);
    await enviarAgendadasVencidas(deps, "req");
    expect(enviar).not.toHaveBeenCalled();
    expect(linha.status).toBe("failed");
  });
});

describe("tipos da mensagem agendada", () => {
  it("schema: texto até 1000, anexo exige mime", () => {
    const base = { body: "x", send_at: "2027-01-01T10:00:00.000Z" };
    expect(criarMensagemAgendadaSchema.safeParse(base).success).toBe(true);
    expect(criarMensagemAgendadaSchema.safeParse({ ...base, body: "a".repeat(1001) }).success).toBe(false);
    expect(criarMensagemAgendadaSchema.safeParse({ ...base, attachment_path: "p" }).success).toBe(false);
    expect(criarMensagemAgendadaSchema.safeParse({ ...base, organization_id: "x" }).success).toBe(false);
  });
  it("instante precisa ser futuro", () => {
    const agora = new Date("2026-12-30T10:00:00Z");
    expect(instanteValido("2026-12-30T09:00:00Z", agora)).toBe(false);
    expect(instanteValido("2026-12-30T10:05:00Z", agora)).toBe(true);
  });
  it("tipo do anexo pelo mime", () => {
    expect(tipoDoAnexo("image/png")).toBe("image");
    expect(tipoDoAnexo("audio/ogg")).toBe("audio");
    expect(tipoDoAnexo("application/pdf")).toBe("document");
  });
});
