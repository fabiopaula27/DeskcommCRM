import { describe, expect, it } from "vitest";

import { mensagemDeErroDaIa, MENSAGEM_TOKENS_ESGOTADOS_TELA } from "@/lib/cobranca/tokens-esgotados-tela";
import { traduzir } from "@/lib/i18n/dicionario";

describe("tokens esgotados na tela", () => {
  it("o código tokens_esgotados vira a mensagem clara, traduzida", () => {
    expect(mensagemDeErroDaIa("tokens_esgotados", "outra", (x) => x)).toBe(
      "Os tokens de IA do seu plano acabaram. Contrate mais em Serviços › Contratar serviços.",
    );
    expect(traduzir(MENSAGEM_TOKENS_ESGOTADOS_TELA, "es")).toContain("Servicios");
  });
  it("outro código mantém a mensagem da API", () => {
    expect(mensagemDeErroDaIa("ai_failed", "A IA não respondeu", (x) => x)).toBe("A IA não respondeu");
  });
});
