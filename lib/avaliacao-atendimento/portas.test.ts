import { describe, expect, it } from "vitest";

import { criarPortasDaAvaliacao } from "./portas";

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
