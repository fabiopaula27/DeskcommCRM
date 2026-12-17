import { describe, expect, it } from "vitest";

import { avaliarEspera, renderAlerta, type MarcaDaEspera } from "./lead-sem-resposta";

const AGORA = new Date("2026-12-17T15:00:00.000Z");
const minAtras = (m: number) => new Date(AGORA.getTime() - m * 60_000).toISOString();

const conversaBase = {
  status: "open",
  is_group: false,
  archived: false,
  contato_bloqueado: false,
  responsavel_user_id: "u1",
  marca: null as MarcaDaEspera | null,
};

function avaliar(
  conversa: Partial<typeof conversaBase>,
  mensagens: { id: string; direcao: "in" | "out"; criada_em: string }[],
  prazoMin = 30,
) {
  return avaliarEspera({ conversa: { ...conversaBase, ...conversa }, mensagens, agora: AGORA, prazoMin });
}

const umaEntradaAntiga = [{ id: "m1", direcao: "in" as const, criada_em: minAtras(45) }];

describe("avaliarEspera", () => {
  it.each([
    ["sem responsável", { responsavel_user_id: null }],
    ["conversa fechada", { status: "closed" }],
    ["grupo", { is_group: true }],
    ["arquivada", { archived: true }],
    ["contato bloqueado", { contato_bloqueado: true }],
  ])("fora: %s", (_nome, parcial) => {
    expect(avaliar(parcial, umaEntradaAntiga)).toEqual({ tipo: "fora" });
  });

  it("fora quando a última mensagem é nossa", () => {
    expect(
      avaliar({}, [
        { id: "m1", direcao: "in", criada_em: minAtras(60) },
        { id: "m2", direcao: "out", criada_em: minAtras(50) },
      ]),
    ).toEqual({ tipo: "fora" });
  });

  it("fora sem nenhuma mensagem", () => {
    expect(avaliar({}, [])).toEqual({ tipo: "fora" });
  });

  it("a âncora é a primeira entrada depois da última saída", () => {
    const r = avaliar({}, [
      { id: "m0", direcao: "in", criada_em: minAtras(200) },
      { id: "m1", direcao: "out", criada_em: minAtras(190) },
      { id: "m2", direcao: "in", criada_em: minAtras(40) },
      { id: "m3", direcao: "in", criada_em: minAtras(10) },
      { id: "m4", direcao: "in", criada_em: minAtras(1) },
    ]);
    expect(r).toMatchObject({ tipo: "vencida", ancoraId: "m2" });
  });

  it("ordena por data mesmo que a lista venha embaralhada", () => {
    const r = avaliar({}, [
      { id: "m4", direcao: "in", criada_em: minAtras(1) },
      { id: "m2", direcao: "in", criada_em: minAtras(40) },
    ]);
    expect(r).toMatchObject({ tipo: "vencida", ancoraId: "m2" });
  });

  it("aguardando antes do prazo", () => {
    expect(avaliar({}, [{ id: "m1", direcao: "in", criada_em: minAtras(29) }])).toEqual({
      tipo: "aguardando",
    });
  });

  it("vence exatamente no prazo", () => {
    expect(avaliar({}, [{ id: "m1", direcao: "in", criada_em: minAtras(30) }])).toMatchObject({
      tipo: "vencida",
    });
  });

  it("sem marca precisa de alerta e de resposta", () => {
    expect(avaliar({}, umaEntradaAntiga)).toEqual({
      tipo: "vencida",
      ancoraId: "m1",
      precisaAlerta: true,
      precisaResposta: true,
    });
  });

  it("marca da mesma âncora com alertado_em: só falta a resposta", () => {
    const r = avaliar({ marca: { mensagem_id: "m1", alertado_em: minAtras(5) } }, umaEntradaAntiga);
    expect(r).toMatchObject({ precisaAlerta: false, precisaResposta: true });
  });

  it("marca da mesma âncora com os dois feitos: nada a fazer", () => {
    const r = avaliar(
      { marca: { mensagem_id: "m1", alertado_em: minAtras(5), ia_respondeu_em: minAtras(4) } },
      umaEntradaAntiga,
    );
    expect(r).toMatchObject({ precisaAlerta: false, precisaResposta: false });
  });

  it("marca de âncora antiga não vale: as duas precisam", () => {
    const r = avaliar(
      { marca: { mensagem_id: "velha", alertado_em: minAtras(500), ia_respondeu_em: minAtras(500) } },
      umaEntradaAntiga,
    );
    expect(r).toMatchObject({ precisaAlerta: true, precisaResposta: true });
  });

  it("tentativas >= 3 desistem", () => {
    const r = avaliar(
      { marca: { mensagem_id: "m1", tentativas_alerta: 3, tentativas_resposta: 3 } },
      umaEntradaAntiga,
    );
    expect(r).toMatchObject({ precisaAlerta: false, precisaResposta: false });
    const r2 = avaliar(
      { marca: { mensagem_id: "m1", tentativas_alerta: 2, tentativas_resposta: 2 } },
      umaEntradaAntiga,
    );
    expect(r2).toMatchObject({ precisaAlerta: true, precisaResposta: true });
  });
});

describe("renderAlerta", () => {
  const vars = { atendente: "Ana", cliente: "João", minutos: 30, link: "https://x/app/inbox/1" };

  it("usa o texto padrão sem template", () => {
    expect(renderAlerta(null, vars)).toBe(
      "Olá, Ana! João está esperando resposta há 30 min: https://x/app/inbox/1",
    );
  });

  it("template vazio cai no padrão", () => {
    expect(renderAlerta("   ", vars)).toBe(renderAlerta(null, vars));
  });

  it("substitui todas as variáveis do template", () => {
    expect(renderAlerta("{cliente} / {cliente} / {atendente} / {minutos} / {link}", vars)).toBe(
      "João / João / Ana / 30 / https://x/app/inbox/1",
    );
  });
});
