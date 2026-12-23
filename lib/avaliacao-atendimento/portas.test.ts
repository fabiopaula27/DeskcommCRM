import { describe, expect, it } from "vitest";

import { __reiniciarDeteccaoDeColunaParaTeste, criarPortasDaAvaliacao } from "./portas";

function comPool() {
  const chamadas: { sql: string; params: unknown[] }[] = [];
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      chamadas.push({ sql, params });
      return { rows: [] };
    },
  };
  const portas = criarPortasDaAvaliacao(pool as never, { log: { info() {}, warn() {}, error() {} } } as never);
  return { portas, chamadas };
}

describe("portas da avaliação — consultas", () => {
  it("leadDaConversa só considera lead aberto (mesma régua do cron)", async () => {
    const { portas, chamadas } = comPool();
    await portas.leadDaConversa("o1", "c1", ["p1"]);
    expect(chamadas[0]!.sql).toMatch(/l\.status\s*=\s*'open'/);
    expect(chamadas[0]!.sql).toMatch(/organization_id\s*=\s*\$1/);
  });

  it("jaAvaliada filtra pelo agente além de org e conversa", async () => {
    const { portas, chamadas } = comPool();
    await portas.jaAvaliada("o1", "ag1", "c1", "2026-12-22T10:00:00Z");
    expect(chamadas[0]!.sql).toMatch(/system_agent_id\s*=\s*\$2/);
    expect(chamadas[0]!.params).toEqual(["o1", "ag1", "c1", "2026-12-22T10:00:00Z"]);
  });
});

describe("portas da avaliação — gravar", () => {
  const avaliacao = {
    organization_id: "o1",
    system_agent_id: "ag1",
    conversation_id: "c1",
    lead_id: "l1",
    contact_id: "ct1",
    user_id: null,
    perfis: ["atendimento"],
    calculada: {
      tipo_atendimento: "duvida",
      notas_por_perfil: {},
      nota_geral: 80,
      classificacao: "boa",
      pontos_positivos: [],
      pontos_negativos: [],
      evidencias: [],
      falhas: [],
      recomendacoes: [],
      confianca: "alta",
    },
    tempos: {},
    ultima_mensagem_em: "2026-12-20T10:00:00.000Z",
    modelo: null,
  } as never;

  it("grava conversa_em com a data da última mensagem avaliada", async () => {
    const chamadas: { sql: string; params: unknown[] }[] = [];
    const pool = {
      query: async (sql: string, params: unknown[]) => {
        chamadas.push({ sql, params });
        return { rows: [{ id: "ev1" }] };
      },
    };
    const portas = criarPortasDaAvaliacao(pool as never, { log: { info() {}, warn() {}, error() {} } } as never);
    expect(await portas.gravar(avaliacao)).toBe("ev1");
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]!.sql).toMatch(/conversa_em\) values \(.*\$19\)/);
    expect(chamadas[0]!.params[18]).toBe("2026-12-20T10:00:00.000Z");
  });

  it("banco sem a coluna (42703) grava sem conversa_em, e lembra disso", async () => {
    __reiniciarDeteccaoDeColunaParaTeste();
    const chamadas: string[] = [];
    const pool = {
      query: async (sql: string) => {
        chamadas.push(sql);
        if (sql.includes("conversa_em")) throw Object.assign(new Error("column does not exist"), { code: "42703" });
        return { rows: [{ id: "ev2" }] };
      },
    };
    const portas = criarPortasDaAvaliacao(pool as never, { log: { info() {}, warn() {}, error() {} } } as never);
    expect(await portas.gravar(avaliacao)).toBe("ev2");
    expect(chamadas).toHaveLength(2);
    expect(chamadas[1]).not.toMatch(/conversa_em/);
    await portas.gravar(avaliacao);
    expect(chamadas).toHaveLength(3); // sem nova tentativa com a coluna
    expect(chamadas[2]).not.toMatch(/conversa_em/);
    __reiniciarDeteccaoDeColunaParaTeste();
  });

  it("outro erro do banco não é engolido", async () => {
    const pool = { query: async () => { throw Object.assign(new Error("x"), { code: "23505" }); } };
    const portas = criarPortasDaAvaliacao(pool as never, { log: { info() {}, warn() {}, error() {} } } as never);
    await expect(portas.gravar(avaliacao)).rejects.toThrow("x");
  });
});
