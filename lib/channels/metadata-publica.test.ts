import { describe, expect, it } from "vitest";

import { semConfiguracaoInterna } from "./metadata-publica";

describe("semConfiguracaoInterna", () => {
  it("mantém a plataforma da conta social para a tela escolher o ícone", () => {
    const c = semConfiguracaoInterna({ id: "1", metadata: { social_platform: "instagram", disabled: false } });
    expect(c.metadata).toEqual({ disabled: false, social_platform: "instagram" });
  });
  it("continua escondendo configuração interna", () => {
    const c = semConfiguracaoInterna({ id: "1", metadata: { ai_test_phone_numbers: ["5511"], disabled: true } });
    expect(c.metadata).toEqual({ disabled: true });
  });
  it("ignora plataforma fora do vocabulário", () => {
    const c = semConfiguracaoInterna({ id: "1", metadata: { social_platform: "tiktok" } });
    expect(c.metadata).toEqual({ disabled: false });
  });
});
