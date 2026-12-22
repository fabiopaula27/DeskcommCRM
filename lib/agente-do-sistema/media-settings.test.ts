import { describe, expect, it } from "vitest";

import { mediaSettingsSchema, normalizarMediaSettings } from "./media-settings";

describe("mediaSettingsSchema", () => {
  it("aceita foto e documento completos", () => {
    const r = mediaSettingsSchema.safeParse({
      foto: { ativo: true, origem: "lead", instrucao: "Leia o comprovante", exemplo_path: "o/system-agents/a/foto-exemplo.png" },
      documento: { ativo: false, origem: "ambos", instrucao: "", exemplo_path: null },
    });
    expect(r.success).toBe(true);
  });

  it("recusa instrução com mais de 2000 caracteres", () => {
    const r = mediaSettingsSchema.safeParse({ foto: { ativo: true, origem: "equipe", instrucao: "x".repeat(2001), exemplo_path: null } });
    expect(r.success).toBe(false);
  });

  it("recusa origem inválida", () => {
    const r = mediaSettingsSchema.safeParse({ foto: { ativo: true, origem: "todos", instrucao: "", exemplo_path: null } });
    expect(r.success).toBe(false);
  });

  it("recusa tipo desconhecido (strict)", () => {
    expect(mediaSettingsSchema.safeParse({ audio: { ativo: true } }).success).toBe(false);
  });

  it("origem padrão é equipe quando omitida", () => {
    const r = mediaSettingsSchema.parse({ foto: { ativo: true } });
    expect(r.foto?.origem).toBe("equipe");
  });
});

describe("normalizarMediaSettings", () => {
  it("lixo vira objeto vazio", () => {
    expect(normalizarMediaSettings(null)).toEqual({});
    expect(normalizarMediaSettings("x")).toEqual({});
    expect(normalizarMediaSettings([])).toEqual({});
  });

  it("preenche origem equipe e demais padrões", () => {
    expect(normalizarMediaSettings({ foto: { ativo: true } })).toEqual({
      foto: { ativo: true, origem: "equipe", instrucao: "", exemplo_path: null },
    });
  });

  it("origem inválida volta para equipe; instrução longa é cortada; tipo estranho ignorado", () => {
    const r = normalizarMediaSettings({
      foto: { ativo: true, origem: "xyz", instrucao: "y".repeat(2500), exemplo_path: 5 },
      audio: { ativo: true },
    });
    expect(r.foto?.origem).toBe("equipe");
    expect(r.foto?.instrucao).toHaveLength(2000);
    expect(r.foto?.exemplo_path).toBeNull();
    expect(Object.keys(r)).toEqual(["foto"]);
  });
});
