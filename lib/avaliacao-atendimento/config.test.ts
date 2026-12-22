import { describe, expect, it } from "vitest";

import { CRITERIOS, PERFIS, evaluationSettingsSchema, normalizarConfigDeAvaliacao } from "./config";

const soma = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

describe("evaluationSettingsSchema", () => {
  it("o padrão tem os dois perfis, cada um somando 100, avaliar após 2h", () => {
    const c = evaluationSettingsSchema.parse({});
    expect(c.perfis).toEqual(["atendimento", "comercial"]);
    expect(soma(c.pesos.atendimento)).toBe(100);
    expect(soma(c.pesos.comercial)).toBe(100);
    expect(c.avaliar_apos_horas).toBe(2);
    expect(c.alerta_central).toBe(true);
    expect(c.nota_minima_alerta).toBe(60);
  });

  it("a tabela de critérios soma 100 por perfil", () => {
    for (const p of PERFIS) expect(CRITERIOS[p].reduce((a, c) => a + c.peso, 0)).toBe(100);
  });

  it("pesos que somam 95 reprovam", () => {
    const r = evaluationSettingsSchema.safeParse({ pesos: { atendimento: { comunicacao: 10 } } });
    expect(r.success).toBe(false);
  });

  it("peso 0 desliga o critério quando o resto soma 100", () => {
    const r = evaluationSettingsSchema.safeParse({ pesos: { atendimento: { conflitos: 0, comunicacao: 18 } } });
    expect(r.success).toBe(true);
  });

  it("perfil inativo não precisa somar 100", () => {
    const r = evaluationSettingsSchema.safeParse({ perfis: ["atendimento"], pesos: { comercial: { oportunidade: 1 } } });
    expect(r.success).toBe(true);
  });

  it("perfis vazio reprova", () => {
    expect(evaluationSettingsSchema.safeParse({ perfis: [] }).success).toBe(false);
  });

  it("critério desconhecido reprova", () => {
    expect(evaluationSettingsSchema.safeParse({ pesos: { atendimento: { inventado: 5 } } }).success).toBe(false);
  });

  it("limites de horas e nota mínima", () => {
    expect(evaluationSettingsSchema.safeParse({ avaliar_apos_horas: 0 }).success).toBe(false);
    expect(evaluationSettingsSchema.safeParse({ avaliar_apos_horas: 73 }).success).toBe(false);
    expect(evaluationSettingsSchema.safeParse({ nota_minima_alerta: 101 }).success).toBe(false);
  });
});

describe("normalizarConfigDeAvaliacao", () => {
  it("lixo devolve o padrão", () => {
    expect(normalizarConfigDeAvaliacao("lixo")).toEqual(evaluationSettingsSchema.parse({}));
    expect(normalizarConfigDeAvaliacao(undefined)).toEqual(evaluationSettingsSchema.parse({}));
    expect(normalizarConfigDeAvaliacao({ perfis: [] })).toEqual(evaluationSettingsSchema.parse({}));
  });

  it("valor válido é preservado", () => {
    expect(normalizarConfigDeAvaliacao({ avaliar_apos_horas: 6 }).avaliar_apos_horas).toBe(6);
  });
});
