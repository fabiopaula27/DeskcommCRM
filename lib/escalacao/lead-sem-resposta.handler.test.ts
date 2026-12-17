import { describe, expect, it, vi } from "vitest";

import {
  createSupabaseLeadSemRespostaDb,
  processarLeadSemResposta,
  type ConversaCandidata,
  type LeadSemRespostaDb,
  type LeadSemRespostaDeps,
  type MarcaGravada,
} from "./lead-sem-resposta.handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTATO = "33333333-3333-4333-8333-333333333333";
const SESSAO = "44444444-4444-4444-8444-444444444444";
const AVISO = "55555555-5555-4555-8555-555555555555";
const ATENDENTE = "66666666-6666-4666-8666-666666666666";
const AGORA = new Date("2026-12-17T15:00:00.000Z");

function conversa(extra: Partial<ConversaCandidata> = {}): ConversaCandidata {
  return {
    id: CONV,
    contact_id: CONTATO,
    channel_session_id: SESSAO,
    status: "claimed",
    is_group: false,
    contato_bloqueado: false,
    nome_do_cliente: "Ana",
    responsavel_user_id: ATENDENTE,
    marca: null,
    ...extra,
  };
}

interface Estado {
  marcas: Map<string, MarcaGravada | null>;
  motivos: string[];
  atividades: string[];
  envios: Array<{ destino: string; body: string }>;
  jobs: Array<Record<string, unknown>>;
}

function montar(opts: {
  ligado?: boolean;
  ia?: boolean;
  numero?: string | null;
  conexao?: string | null;
  janela?: boolean;
  agente?: boolean;
  envio?: "enviado" | "adiado" | "falhou";
  janelaDaResposta?: boolean;
  conversas?: ConversaCandidata[];
  /** Cópia velha que a varredura devolve (corrida entre rodadas). */
  snapshot?: MarcaGravada | null;
  /** Marca real no banco, quando difere da cópia da varredura. */
  marcaReal?: MarcaGravada | null;
} = {}): { deps: LeadSemRespostaDeps; estado: Estado } {
  const estado: Estado = { marcas: new Map(), motivos: [], atividades: [], envios: [], jobs: [] };
  const conversas = opts.conversas ?? [conversa()];
  for (const c of conversas) estado.marcas.set(c.id, opts.marcaReal !== undefined ? opts.marcaReal : c.marca);
  const db: LeadSemRespostaDb = {
    configDaOrg: async () => ({
      ligado: opts.ligado ?? true,
      minutos: 30,
      template: null,
      iaResponde: opts.ia ?? false,
    }),
    conversasCandidatas: async () =>
      conversas.map((c) => ({
        ...c,
        marca: opts.snapshot !== undefined ? opts.snapshot : (estado.marcas.get(c.id) ?? null),
      })),
    marca: async (_org, id) => estado.marcas.get(id) ?? null,
    mensagens: async () => [
      { id: "m-out", direcao: "out", criada_em: "2026-12-17T13:00:00.000Z" },
      { id: "m-in-1", direcao: "in", criada_em: "2026-12-17T14:00:00.000Z" },
      { id: "m-in-2", direcao: "in", criada_em: "2026-12-17T14:10:00.000Z" },
    ],
    // Imita o filtro do PostgREST: casa pelos campos filtrados, não pela marca inteira.
    reivindica: async (_org, id, esperada, nova) => {
      const atual = estado.marcas.get(id) ?? null;
      if (!esperada) {
        if (atual) return false;
      } else if (
        !atual ||
        atual.mensagem_id !== esperada.mensagem_id ||
        (atual.reivindicado_em ?? null) !== (esperada.reivindicado_em ?? null)
      ) {
        return false;
      }
      estado.marcas.set(
        id,
        atual && atual.mensagem_id === nova.mensagem_id
          ? { ...atual, reivindicado_em: nova.reivindicado_em }
          : nova,
      );
      return true;
    },
    grava: async (_org, id, reivindicadoEm, nova) => {
      if (estado.marcas.get(id)?.reivindicado_em !== reivindicadoEm) return;
      estado.marcas.set(id, nova);
    },
    numeroDoAtendente: async () => (opts.numero === undefined ? "+5511999990000" : opts.numero),
    nomeDoAtendente: async () => "Bruno",
    conexaoDoAviso: async () => (opts.conexao === undefined ? AVISO : opts.conexao),
    janelaAberta: async (_org, sessao) =>
      sessao === SESSAO ? (opts.janelaDaResposta ?? true) : (opts.janela ?? true),
    temAgentePublicado: async () => opts.agente ?? true,
    registraMotivo: async (_org, motivo) => {
      estado.motivos.push(motivo);
    },
    atividade: async (_org, _c, _conv, reason) => {
      estado.atividades.push(reason);
    },
  };
  const deps: LeadSemRespostaDeps = {
    db,
    urlPublica: "https://crm.exemplo",
    enviaAlerta: vi.fn(async (_org, _sessao, destino, body) => {
      estado.envios.push({ destino, body });
      return opts.envio ?? "enviado";
    }),
    enfileiraResposta: vi.fn(async (_org, payload) => {
      estado.jobs.push(payload);
    }),
  };
  return { deps, estado };
}

const rodar = (deps: LeadSemRespostaDeps) => processarLeadSemResposta(null as never, { orgId: ORG, agora: AGORA }, deps);

describe("processarLeadSemResposta", () => {
  it("org com o bloco desligado não é varrida", async () => {
    const { deps, estado } = montar({ ligado: false });
    const spy = vi.spyOn(deps.db, "conversasCandidatas");
    expect(await rodar(deps)).toEqual({ alertas: 0, respostas: 0, adiados: 0 });
    expect(spy).not.toHaveBeenCalled();
    expect(estado.envios).toHaveLength(0);
  });

  it("alerta o responsável uma vez, com link da conversa, e grava a marca na âncora", async () => {
    const { deps, estado } = montar();
    expect(await rodar(deps)).toEqual({ alertas: 1, respostas: 0, adiados: 0 });
    expect(estado.envios).toHaveLength(1);
    expect(estado.envios[0]!.destino).toBe("+5511999990000");
    expect(estado.envios[0]!.body).toContain("Bruno");
    expect(estado.envios[0]!.body).toContain("Ana");
    expect(estado.envios[0]!.body).toContain("60 min");
    expect(estado.envios[0]!.body).toContain(`https://crm.exemplo/app/inbox?id=${CONV}`);
    const marca = estado.marcas.get(CONV)!;
    expect(marca.mensagem_id).toBe("m-in-1");
    expect(marca.alertado_em).toBe(AGORA.toISOString());
    expect(marca.reivindicado_em).toBeUndefined();
    expect(estado.atividades).toHaveLength(1);
  });

  it("a rodada seguinte sobre a mesma espera não alerta de novo", async () => {
    const { deps, estado } = montar();
    await rodar(deps);
    expect(await rodar(deps)).toEqual({ alertas: 0, respostas: 0, adiados: 0 });
    expect(estado.envios).toHaveLength(1);
  });

  it("reivindicação dupla na mesma rodada → um só envio", async () => {
    const { deps, estado } = montar({ conversas: [conversa(), conversa()] });
    const r = await rodar(deps);
    expect(r.alertas).toBe(1);
    expect(estado.envios).toHaveLength(1);
  });

  it("reivindicação em curso (de outra rodada, recente) não é tocada", async () => {
    const emCurso: MarcaGravada = { mensagem_id: "m-in-1", reivindicado_em: "2026-12-17T14:58:00.000Z" };
    const { deps, estado } = montar({ conversas: [conversa({ marca: emCurso })] });
    expect((await rodar(deps)).alertas).toBe(0);
    expect(estado.envios).toHaveLength(0);
  });

  it("fora da janela → adiado e marca liberada", async () => {
    const { deps, estado } = montar({ janela: false });
    expect(await rodar(deps)).toEqual({ alertas: 0, respostas: 0, adiados: 1 });
    expect(estado.envios).toHaveLength(0);
    const marca = estado.marcas.get(CONV)!;
    expect(marca.reivindicado_em).toBeUndefined();
    expect(marca.alertado_em).toBeUndefined();
    expect(marca.tentativas_alerta ?? 0).toBe(0);
  });

  it("envio que falha conta tentativa e libera para a próxima rodada", async () => {
    const { deps, estado } = montar({ envio: "falhou" });
    await rodar(deps);
    expect(estado.marcas.get(CONV)!.tentativas_alerta).toBe(1);
    await rodar(deps);
    await rodar(deps);
    await rodar(deps);
    expect(estado.envios).toHaveLength(3);
  });

  it("sem número → motivo sem_numero_do_atendente e a resposta da IA ainda sai", async () => {
    const { deps, estado } = montar({ numero: null, ia: true });
    expect(await rodar(deps)).toEqual({ alertas: 0, respostas: 1, adiados: 0 });
    expect(estado.motivos).toEqual(["sem_numero_do_atendente"]);
    expect(estado.jobs).toHaveLength(1);
    expect(estado.jobs[0]).toMatchObject({
      conversation_id: CONV,
      contact_id: CONTATO,
      channel_session_id: SESSAO,
      inbound_message_id: "m-in-2",
    });
    expect(estado.marcas.get(CONV)!.ia_respondeu_em).toBe(AGORA.toISOString());
    // enfileirar não é enviar: a timeline diz "solicitada", nunca "respondeu"
    expect(estado.atividades).toEqual([expect.stringMatching(/^Resposta da IA solicitada/)]);
    // não insiste no alerta impossível nesta espera
    await rodar(deps);
    expect(estado.motivos).toHaveLength(1);
    expect(estado.jobs).toHaveLength(1);
  });

  it("sem conexão de aviso → motivo sem_conexao_de_aviso", async () => {
    const { deps, estado } = montar({ conexao: null });
    await rodar(deps);
    expect(estado.motivos).toEqual(["sem_conexao_de_aviso"]);
    expect(estado.envios).toHaveLength(0);
  });

  it("IA ligada sem agente publicado → motivo e desiste da resposta nesta espera", async () => {
    const { deps, estado } = montar({ ia: true, agente: false });
    expect(await rodar(deps)).toEqual({ alertas: 1, respostas: 0, adiados: 0 });
    expect(estado.motivos).toEqual(["sem_agente_publicado"]);
    expect(estado.marcas.get(CONV)!.tentativas_resposta).toBe(3);
    expect(estado.jobs).toHaveLength(0);
  });

  it("opção da IA desligada → nenhum turno enfileirado", async () => {
    const { deps, estado } = montar({ ia: false });
    await rodar(deps);
    expect(estado.jobs).toHaveLength(0);
  });

  it("conversa fora (grupo, bloqueado, fechada, sem responsável) não é tocada", async () => {
    const { deps, estado } = montar({
      ia: true,
      conversas: [
        conversa({ id: "c-grupo", is_group: true }),
        conversa({ id: "c-bloq", contato_bloqueado: true }),
        conversa({ id: "c-fechada", status: "closed" }),
        conversa({ id: "c-sem", responsavel_user_id: null }),
      ],
    });
    expect(await rodar(deps)).toEqual({ alertas: 0, respostas: 0, adiados: 0 });
    expect(estado.envios).toHaveLength(0);
    expect(estado.jobs).toHaveLength(0);
  });

  it("cópia velha de rodada sobreposta: marca real já alertada → nenhum segundo envio", async () => {
    const { deps, estado } = montar({
      snapshot: { mensagem_id: "m-in-1" },
      marcaReal: { mensagem_id: "m-in-1", alertado_em: "2026-12-17T14:55:00.000Z" },
    });
    expect((await rodar(deps)).alertas).toBe(0);
    expect(estado.envios).toHaveLength(0);
    expect(estado.marcas.get(CONV)!.alertado_em).toBe("2026-12-17T14:55:00.000Z");
    expect(estado.marcas.get(CONV)!.reivindicado_em).toBeUndefined();
  });

  it("resposta da IA fora da janela do canal da conversa → não enfileira nem marca nem conta tentativa", async () => {
    const { deps, estado } = montar({ ia: true, janelaDaResposta: false });
    const r = await rodar(deps);
    expect(r.respostas).toBe(0);
    expect(r.adiados).toBe(1);
    expect(estado.jobs).toHaveLength(0);
    const marca = estado.marcas.get(CONV)!;
    expect(marca.ia_respondeu_em).toBeUndefined();
    expect(marca.tentativas_resposta ?? 0).toBe(0);
  });
});

describe("varredura de candidatas", () => {
  it("lê as esperas mais recentes primeiro — as já tratadas não tomam o limite", async () => {
    const order = vi.fn();
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "not"]) q[m] = () => q;
    q.order = (c: string, o: { ascending: boolean }) => {
      order(c, o);
      return q;
    };
    q.limit = async () => ({ data: [], error: null });
    const admin = { from: () => q } as unknown as Parameters<typeof createSupabaseLeadSemRespostaDb>[0];
    const db = createSupabaseLeadSemRespostaDb(admin, {
      conexaoDoAviso: async () => null,
      nomeDoAtendente: async () => null,
    });
    await db.conversasCandidatas(ORG);
    expect(order).toHaveBeenCalledWith("last_inbound_at", { ascending: false });
  });
});
