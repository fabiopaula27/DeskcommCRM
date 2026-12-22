import { describe, expect, it } from "vitest";
import { CONFIG_DE_AVALIACAO_PADRAO } from "./config";
import { sanearBruto, sanearSaida, saidaDaIaSchema } from "./saida";

const ids = new Set(["m1", "m2"]);
const base = {
  tipo_atendimento: "suporte",
  perfis: [{ perfil: "atendimento", notas: { comunicacao: 10, resolucao: 5 } }],
  pontos_positivos: ["a"],
  pontos_negativos: [],
  evidencias: [{ mensagem_id: "m1", trecho: "oi", criterio: "comunicacao", natureza: "fato" }],
  falhas: [],
  recomendacoes: [],
  confianca: 0.8,
};
const cfgAtendimento = { ...CONFIG_DE_AVALIACAO_PADRAO, perfis: ["atendimento" as const] };

describe("sanearSaida", () => {
  it("calcula nota do perfil, geral e classificação", () => {
    const r = sanearSaida(saidaDaIaSchema.parse(base), ids, cfgAtendimento);
    expect(r.notas_por_perfil.atendimento?.nota).toBe(25);
    expect(r.nota_geral).toBe(25);
    expect(r.classificacao).toBe("critico");
  });
  it("descarta evidência com id alheio e critério inventado; clampa 14 → 10", () => {
    const entrada = saidaDaIaSchema.parse({
      ...base,
      perfis: [{ perfil: "atendimento", notas: { comunicacao: 14, inventado: 9, empatia: -3 } }],
      evidencias: [...base.evidencias, { mensagem_id: "outra", trecho: "x", criterio: "comunicacao", natureza: "fato" }],
      falhas: [{ tipo: "t", descricao: "d", mensagem_id: "outra" }, { tipo: "t", descricao: "d" }],
    });
    const r = sanearSaida(entrada, ids, cfgAtendimento);
    expect(r.notas_por_perfil.atendimento?.notas).toEqual({ comunicacao: 10, empatia: 0 });
    expect(r.evidencias).toHaveLength(1);
    expect(r.falhas).toHaveLength(1);
  });
  it("descarta perfil não ativo; sem perfil sobrevivente → 0 e crítico", () => {
    const entrada = saidaDaIaSchema.parse({ ...base, perfis: [{ perfil: "comercial", notas: { oportunidade: 10 } }] });
    const r = sanearSaida(entrada, ids, cfgAtendimento);
    expect(r.notas_por_perfil).toEqual({});
    expect(r.nota_geral).toBe(0);
    expect(r.classificacao).toBe("critico");
  });
  it("média dos perfis aplicados", () => {
    const entrada = saidaDaIaSchema.parse({
      ...base,
      perfis: [
        { perfil: "atendimento", notas: { comunicacao: 10 } },
        { perfil: "comercial", notas: { oportunidade: 10 } },
      ],
    });
    const r = sanearSaida(entrada, ids, CONFIG_DE_AVALIACAO_PADRAO);
    expect(r.nota_geral).toBe(15);
  });
  it("limita listas a 10 itens, textos a 500 chars e confiança a 0–1", () => {
    const entrada = saidaDaIaSchema.parse({
      ...base,
      pontos_positivos: Array.from({ length: 15 }, () => "x".repeat(600)),
      confianca: 3,
    });
    const r = sanearSaida(entrada, ids, cfgAtendimento);
    expect(r.pontos_positivos).toHaveLength(10);
    expect(r.pontos_positivos[0]).toHaveLength(500);
    expect(r.confianca).toBe(1);
    expect(sanearSaida({ ...entrada, confianca: -1 }, ids, cfgAtendimento).confianca).toBe(0);
  });
});

describe("sanearBruto (tolerância)", () => {
  it("perfil desconhecido não derruba os demais", () => {
    const r = sanearBruto({ ...base, perfis: [{ perfil: "vendas", notas: { x: 1 } }, ...base.perfis] }, ids, cfgAtendimento);
    expect(r.notas_por_perfil.atendimento?.nota).toBe(25);
  });
  it("natureza desconhecida vira interpretacao; confianca string e listas ausentes toleradas", () => {
    const { falhas: _f, ...semFalhas } = base;
    const r = sanearBruto(
      { ...semFalhas, confianca: "0.8", evidencias: [{ ...base.evidencias[0], natureza: "opiniao" }] },
      ids,
      cfgAtendimento,
    );
    expect(r.evidencias[0]?.natureza).toBe("interpretacao");
    expect(r.confianca).toBe(0.8);
    expect(r.falhas).toEqual([]);
  });
  it("lixo total → 0 e crítico, sem lançar", () => {
    for (const lixo of ["lixo", null, 42, []]) {
      const r = sanearBruto(lixo, ids, cfgAtendimento);
      expect(r.nota_geral).toBe(0);
      expect(r.classificacao).toBe("critico");
    }
  });
  it("descarta itens em branco antes do limite", () => {
    const r = sanearBruto({ ...base, pontos_positivos: ["  ", "", "ok"] }, ids, cfgAtendimento);
    expect(r.pontos_positivos).toEqual(["ok"]);
  });
});

describe("sanearBruto (item torto não apaga a lista)", () => {
  it("perfil malformado não zera os outros", () => {
    const r = sanearBruto({ ...base, perfis: [{ perfil: "atendimento", notas: { comunicacao: 8 } }, { lixo: true }] }, ids, cfgAtendimento);
    expect(r.notas_por_perfil.atendimento?.notas).toEqual({ comunicacao: 8 });
  });
  it("evidência sem mensagem_id some, a válida fica", () => {
    const r = sanearBruto({ ...base, evidencias: [{ trecho: "x", criterio: "c", natureza: "fato" }, base.evidencias[0]] }, ids, cfgAtendimento);
    expect(r.evidencias).toHaveLength(1);
    expect(r.evidencias[0]?.mensagem_id).toBe("m1");
  });
  it("item null em lista de textos some", () => {
    const r = sanearBruto({ ...base, pontos_positivos: ["ok", null] }, ids, cfgAtendimento);
    expect(r.pontos_positivos).toEqual(["ok"]);
  });
  it("nota null ou vazia é pulada, não vira 0", () => {
    const r = sanearBruto({ ...base, perfis: [{ perfil: "atendimento", notas: { comunicacao: null, resolucao: "", empatia: "7" } }] }, ids, cfgAtendimento);
    expect(r.notas_por_perfil.atendimento?.notas).toEqual({ empatia: 7 });
  });
});
