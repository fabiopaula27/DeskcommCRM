import { describe, expect, it } from "vitest";

import { nomeDaSaudacao } from "./saudacao";

describe("nomeDaSaudacao", () => {
  it("usa o nome completo do perfil", () => {
    expect(nomeDaSaudacao({ full_name: "  Maria Souza ", email: "maria@x.com" })).toBe("Maria Souza");
  });
  it("sem nome no perfil, usa a parte do e-mail antes do @", () => {
    expect(nomeDaSaudacao({ full_name: null, email: "consultor02@x.com" })).toBe("consultor02");
    expect(nomeDaSaudacao({ full_name: "   ", email: "ana@x.com" })).toBe("ana");
  });
});
