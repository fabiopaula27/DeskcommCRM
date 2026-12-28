import { describe, expect, it } from "vitest";

import { lerPendencias } from "@/lib/conversoes/estado-da-conexao";

describe("lerPendencias", () => {
  it("não lista envios pulados (lead orgânico não é pendência)", async () => {
    const filtros: [string, string, unknown][] = [];
    const construtor = {
      select: () => construtor,
      eq: (c: string, v: unknown) => (filtros.push(["eq", c, v]), construtor),
      neq: (c: string, v: unknown) => (filtros.push(["neq", c, v]), construtor),
      not: (c: string, op: string, v: unknown) => (filtros.push([`not.${op}`, c, v]), construtor),
      or: (v: string) => (filtros.push(["or", "", v]), construtor),
      order: () => construtor,
      limit: async () => ({ data: [], error: null }),
    };
    const admin = { from: () => construtor };

    await lerPendencias(admin as never, "org-1");

    expect(filtros).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(filtros).toContainEqual(["neq", "status", "sent"]);
    expect(filtros).toContainEqual([
      "or",
      "",
      "status.neq.skipped,reason.not.in.(sem_atribuicao,sem_contato,plataforma_desconhecida,anterior_a_configuracao)",
    ]);
  });
});
