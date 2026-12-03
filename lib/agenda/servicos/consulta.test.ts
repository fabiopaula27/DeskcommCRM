import { describe, expect, it, vi } from "vitest";

vi.mock("./regras", async (orig) => ({
  ...(await orig<typeof import("./regras")>()),
  candidatosDoServico: () =>
    Array.from({ length: 130 }, (_, i) => ({ starts_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() })),
}));

import { consultarServico, type DadosDoServico } from "./consulta";

function dbFalso(falharUmaVez = false) {
  let falhou = false;
  const chamadas: number[] = [];
  const rpc = vi.fn(async (_n: string, args: { p_starts: string[] }) => {
    chamadas.push(args.p_starts.length);
    if (falharUmaVez && !falhou) {
      falhou = true;
      return { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } };
    }
    return { data: args.p_starts.map((s) => ({ available: true, reason: null, starts_at: s })), error: null };
  });
  return { db: { rpc } as never, chamadas };
}

const servico = { event_type_id: "00000000-0000-4000-8000-000000000001", schedule: [] } as unknown as DadosDoServico;
const params = { de: new Date(), ate: new Date(), agora: new Date() };

describe("consultarServico em lotes", () => {
  it("divide em lotes de 60 e mantém a ordem", async () => {
    const { db, chamadas } = dbFalso();
    const r = await consultarServico(db, "org", servico, params);
    expect(chamadas.sort((a, b) => b - a)).toEqual([60, 60, 10]);
    expect(r.availability).toHaveLength(130);
    expect(r.availability.map((a) => a.starts_at)).toEqual(r.candidates.map((c) => c.starts_at));
  });

  it("tenta de novo uma vez quando o banco estoura o tempo", async () => {
    const { db } = dbFalso(true);
    const r = await consultarServico(db, "org", servico, params);
    expect(r.availability).toHaveLength(130);
  });
});
