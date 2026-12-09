/**
 * A REGRA do aviso de mensagem atendente — sem banco e sem rede.
 */
import { beforeEach, describe, expect, it } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";

import {
  aplicaAvisoAoAtendente,
  renderizarAvisoAoAtendente,
  proximaHoraDoAviso,
  type AvisoAoAtendenteDb,
  type AvisoAoAtendenteDeps,
  type ConfigDoAvisoAoAtendente,
  type PessoaDoGrupo,
} from "./aviso-ao-atendente";
import type { EntregaDeAgendamento } from "./aviso-de-agendamento";

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "22222222-2222-4222-8222-222222222222";
const PRINCIPAL = "33333333-3333-4333-8333-333333333333";
const EXTRA = "44444444-4444-4444-8444-444444444444";
const GRUPO = "55555555-5555-4555-8555-555555555555";
const FUSO = "America/Sao_Paulo";
/** 14h em São Paulo. */
const TARDE = new Date("2026-10-21T17:00:00.000Z");
/** 23h em São Paulo. */
const NOITE = new Date("2026-10-22T02:00:00.000Z");

interface Mundo {
  config: ConfigDoAvisoAoAtendente | null;
  grupoDe: Record<string, string>;
  pessoas: PessoaDoGrupo[];
  status: string;
  entregas: Array<EntregaDeAgendamento & { event_id: string }>;
  enviadas: Array<{ to: string; body: string }>;
  auditadas: string[];
}

let mundo: Mundo;

function novoMundo(): Mundo {
  return {
    config: { ligado: true, template: null, channel_session_id: CANAL },
    grupoDe: { [PRINCIPAL]: GRUPO },
    pessoas: [
      { user_id: "u1", nome: "Ana", whatsapp_e164: "+5531999990001" },
      { user_id: "u2", nome: "Beto", whatsapp_e164: "+5531999990002" },
    ],
    status: "confirmed",
    entregas: [],
    enviadas: [],
    auditadas: [],
  };
}

function db(agora: Date): AvisoAoAtendenteDb {
  return {
    carregaCanal: async () => ({ id: CANAL, status: "WORKING", archived_at: null, aceitaMensagemLivre: true }),
    atualizaEntrega: async (_o, id, patch) => {
      const e = mundo.entregas.find((x) => x.id === id);
      if (e) Object.assign(e, patch, { updated_at: agora.toISOString() });
    },
    destinoEhDaPropriaOrganizacao: async () => false,
    contatoAnonimizado: async () => false,
    nomeDoContato: async (_o, id) => (id === "c1" ? "Maria" : "João"),
    nomeDoServico: async () => "Consultoria",
    fusoDaOrganizacao: async () => FUSO,
    carregaConfigDoAtendente: async () => mundo.config,
    carregaAgendamento: async (_o, id) => ({
      id,
      status: mundo.status,
      starts_at: "2026-10-23T13:30:00.000Z",
      contact_id: "c1",
      event_type_id: "t1",
      title: null,
    }),
    grupoDaPrincipal: async (_o, id) => (mundo.grupoDe[id] ? { id: mundo.grupoDe[id] } : null),
    pessoasDoGrupo: async () => mundo.pessoas,
    contatosDoGrupo: async () => ["Maria", "João"],
    reivindica: async (e) => {
      const ja = mundo.entregas.find((x) => x.event_id === e.eventId && x.destino === e.destino);
      if (ja) return { criada: false, entrega: ja };
      const nova = {
        id: `e${mundo.entregas.length + 1}`,
        organization_id: ORG,
        appointment_id: e.appointmentId,
        evento: e.evento,
        alvo: "numero" as const,
        destino: e.destino,
        status: "pendente",
        tentativas: 0,
        created_at: agora.toISOString(),
        updated_at: "2000-01-01T00:00:00.000Z",
        event_id: e.eventId,
      };
      mundo.entregas.push(nova);
      return { criada: true, entrega: nova };
    },
    houveAvisoAoAtendente: async (_o, appointmentId, destino) =>
      mundo.entregas.some((e) => e.appointment_id === appointmentId && e.destino === destino && e.status === "enviado"),
  };
}

function deps(agora: Date): AvisoAoAtendenteDeps {
  return {
    db: db(agora),
    transporte: {
      configurado: async () => true,
      resolveDestino: async (_o, _c, tel) => `${tel.replace("+", "")}@c.us`,
      envia: async (_o, _c, to, body) => {
        mundo.enviadas.push({ to, body });
        return { externalId: `x${mundo.enviadas.length}` };
      },
    },
    pacing: { decide: async () => ({ liberado: true }), registraEnvio: async () => undefined },
    clock: () => agora,
    origemDoDreno: () => "worker",
    audita: (a) => {
      mundo.auditadas.push(a.action);
    },
  };
}

function evento(tipo: string, id: string, emitidoEm: Date, appointmentId = PRINCIPAL): EventRow {
  return {
    id,
    organization_id: ORG,
    event_type: tipo,
    entity_kind: "calendar_appointment",
    entity_id: appointmentId,
    payload: { appointment_id: appointmentId },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: emitidoEm.toISOString(),
  };
}

beforeEach(() => {
  mundo = novoMundo();
});

describe("renderizarAvisoAoAtendente", () => {
  const v = {
    atendente: "Ana",
    cliente: "Maria",
    participantes: "Maria, João",
    servico: "Consultoria",
    data: "23/10/2026",
    hora: "10:30",
    acao: "remarcado" as const,
  };

  it("substitui todos os marcadores", () => {
    const texto = renderizarAvisoAoAtendente(
      "{atendente}|{cliente}|{participantes}|{servico}|{data}|{hora}|{acao}|{atendente}",
      v,
    );
    expect(texto).toBe("Ana|Maria|Maria, João|Consultoria|23/10/2026|10:30|remarcado|Ana");
  });

  it("template vazio usa o padrão", () => {
    const esperado = "Olá Ana, reunião remarcado: Consultoria com Maria, João em 23/10/2026 às 10:30.";
    expect(renderizarAvisoAoAtendente(null, v)).toBe(esperado);
    expect(renderizarAvisoAoAtendente("   ", v)).toBe(esperado);
  });
});

describe("aplicaAvisoAoAtendente", () => {
  it("desligado → nenhum envio", async () => {
    mundo.config = { ligado: false, template: null, channel_session_id: CANAL };
    const r = await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.created", "ev1", TARDE));
    expect(r.status).toBe("skipped");
    expect(mundo.enviadas).toHaveLength(0);
  });

  it("sem conexão → não envia e diz o motivo", async () => {
    mundo.config = { ligado: true, template: null, channel_session_id: null };
    const r = await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.created", "ev1", TARDE));
    expect(r.detail).toBe("sem_conexao");
    expect(mundo.enviadas).toHaveLength(0);
  });

  it("envia uma mensagem a cada atendente com o texto personalizado", async () => {
    mundo.config = { ligado: true, template: "Oi {atendente}: {acao} com {cliente} às {hora}", channel_session_id: CANAL };
    const r = await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.created", "ev1", TARDE));
    expect(r.status).toBe("ok");
    expect(r.enviados).toBe(2);
    expect(mundo.enviadas.map((e) => e.body)).toEqual(["Oi Ana: marcado com Maria às 10:30", "Oi Beto: marcado com Maria às 10:30"]);
    expect(mundo.auditadas).toEqual(["agenda.aviso_atendente_enviado", "agenda.aviso_atendente_enviado"]);
  });

  it("só a linha principal do grupo dispara (linha extra ignora)", async () => {
    const r = await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.rescheduled", "ev2", TARDE, EXTRA));
    expect(r.status).toBe("skipped");
    expect(r.detail).toBe("nao_e_principal_de_grupo");
    expect(mundo.enviadas).toHaveLength(0);
  });

  it("created antes de o grupo existir espera, e depois envia", async () => {
    mundo.grupoDe = {};
    const r1 = await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.created", "ev1", TARDE));
    expect(r1.status).toBe("retry");
    mundo.grupoDe = { [PRINCIPAL]: GRUPO };
    const depois = new Date(TARDE.getTime() + 20_000);
    const r2 = await aplicaAvisoAoAtendente(deps(depois), evento("appointment.created", "ev1", TARDE));
    expect(r2.enviados).toBe(2);
  });

  it("created de agendamento individual é pulado depois da espera", async () => {
    mundo.grupoDe = {};
    const depois = new Date(TARDE.getTime() + 5 * 60_000);
    const r = await aplicaAvisoAoAtendente(deps(depois), evento("appointment.created", "ev1", TARDE));
    expect(r.status).toBe("skipped");
  });

  it("atendente sem telefone vai para pulados", async () => {
    mundo.pessoas = [
      { user_id: "u1", nome: "Ana", whatsapp_e164: "+5531999990001" },
      { user_id: "u3", nome: "Caio", whatsapp_e164: null },
    ];
    const r = await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.created", "ev1", TARDE));
    expect(r.enviados).toBe(1);
    expect(r.pulados).toEqual([{ user_id: "u3", motivo: "sem_telefone" }]);
  });

  it("madrugada adia como o aviso existente", async () => {
    const r = await aplicaAvisoAoAtendente(deps(NOITE), evento("appointment.created", "ev1", NOITE));
    expect(r.status).toBe("retry");
    expect(r.retry_at).toBe(proximaHoraDoAviso(NOITE, FUSO).toISOString());
    expect(r.retry_at).toBe("2026-10-22T10:00:00.000Z");
    expect(mundo.enviadas).toHaveLength(0);
    expect(mundo.entregas).toHaveLength(0);
  });

  it("mesmo evento duas vezes não reenvia", async () => {
    await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.created", "ev1", TARDE));
    const r = await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.created", "ev1", TARDE));
    expect(mundo.enviadas).toHaveLength(2);
    expect(r.enviados).toBe(0);
    expect(mundo.entregas.every((e) => e.event_id === "ev1")).toBe(true);
  });

  it("remarcar é um aviso só por atendente (remarcado, nunca cancelado + marcado)", async () => {
    await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.created", "ev1", TARDE));
    mundo.enviadas = [];
    await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.rescheduled", "ev2", TARDE));
    expect(mundo.enviadas).toHaveLength(2);
    expect(mundo.enviadas.every((e) => e.body.includes("remarcado"))).toBe(true);
  });

  it("cancelamento só avisa quem soube da reunião", async () => {
    mundo.status = "cancelled";
    const r = await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.cancelled", "ev3", TARDE));
    expect(r.enviados).toBe(0);
    expect(mundo.enviadas).toHaveLength(0);
  });

  it("cancelamento depois de marcado avisa cada atendente", async () => {
    await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.created", "ev1", TARDE));
    mundo.status = "cancelled";
    mundo.enviadas = [];
    const r = await aplicaAvisoAoAtendente(deps(TARDE), evento("appointment.cancelled", "ev3", TARDE));
    expect(r.enviados).toBe(2);
    expect(mundo.enviadas[0]?.body).toContain("cancelado");
  });

  it("evento sem created_at é tratado como velho (nenhuma espera sem fim)", async () => {
    mundo.grupoDe = {};
    const row = { ...evento("appointment.created", "ev1", TARDE), created_at: undefined } as unknown as EventRow;
    const r = await aplicaAvisoAoAtendente(deps(TARDE), row);
    expect(r).toMatchObject({ status: "skipped", detail: "evento_velho" });
  });

  it("a espera pelo grupo termina: depois do teto o created é pulado", async () => {
    mundo.grupoDe = {};
    let agora = TARDE;
    let r = await aplicaAvisoAoAtendente(deps(agora), evento("appointment.created", "ev1", TARDE));
    let rodadas = 0;
    while (r.status === "retry" && rodadas < 50) {
      agora = new Date(r.retry_at as string);
      r = await aplicaAvisoAoAtendente(deps(agora), evento("appointment.created", "ev1", TARDE));
      rodadas += 1;
    }
    expect(r.status).toBe("skipped");
    expect(rodadas).toBeLessThan(10);
  });

  it("reivindicação sem linha (23505 de outra chave) pede outra rodada, não pula", async () => {
    const base = deps(TARDE);
    const r = await aplicaAvisoAoAtendente(
      { ...base, db: { ...base.db, reivindica: async () => ({ criada: false, entrega: null }) } },
      evento("appointment.created", "ev1", TARDE),
    );
    expect(r.status).toBe("retry");
    expect(mundo.enviadas).toHaveLength(0);
  });
});

describe("adapter: a releitura do 23505 é por chave própria", () => {
  function adminFalso(filtros: Array<Record<string, unknown>>) {
    const consulta = () => {
      const f: Record<string, unknown> = {};
      filtros.push(f);
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => {
          f[c] = v;
          return q;
        },
        maybeSingle: async () => ({ data: { id: "dono", status: "enviado" }, error: null }),
      };
      return q;
    };
    return {
      from: () => ({
        insert: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: { code: "23505", message: "dup" } }) }) }),
        select: () => consulta(),
      }),
    } as never;
  }

  it("aviso ao dono relê com tipo 'aviso'; atendente relê com tipo 'atendente' e destino", async () => {
    const { createSupabaseAvisoDeAgendamentoDb } = await import("./aviso-de-agendamento");
    const { createSupabaseAvisoAoAtendenteDb } = await import("./aviso-ao-atendente");
    const filtros: Array<Record<string, unknown>> = [];
    const doDono = createSupabaseAvisoDeAgendamentoDb(adminFalso(filtros), {} as never);
    const r = await doDono.reivindicaAviso({
      organizationId: ORG, eventId: "ev1", appointmentId: PRINCIPAL, evento: "appointment.created",
      alvo: "numero", destino: "+5531999990000", channelSessionId: CANAL, status: "pendente",
    });
    expect(r).toMatchObject({ criada: false, entrega: { id: "dono" } });
    expect(filtros[0]).toEqual({ organization_id: ORG, tipo: "aviso", event_id: "ev1", alvo: "numero" });

    const doAtendente = createSupabaseAvisoAoAtendenteDb(adminFalso(filtros), doDono);
    await doAtendente.reivindica({
      organizationId: ORG, eventId: "ev1", appointmentId: PRINCIPAL, evento: "appointment.created",
      destino: "+5531999990001", channelSessionId: CANAL,
    });
    expect(filtros[1]).toEqual({ organization_id: ORG, tipo: "atendente", event_id: "ev1", destino: "+5531999990001" });
  });
});
