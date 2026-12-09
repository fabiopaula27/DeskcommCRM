import { describe, expect, it } from "vitest";

import { whatsappDoMembroParaE164 } from "./whatsapp-do-membro";

describe("whatsappDoMembroParaE164", () => {
  it.each([
    ["16 99999-0000", "+5516999990000"],
    ["(16) 99999-0000", "+5516999990000"],
    ["16999990000", "+5516999990000"],
    ["016999990000", "+5516999990000"],
    ["5516999990000", "+5516999990000"],
    ["+55 16 99999-0000", "+5516999990000"],
    ["005516999990000", "+5516999990000"],
    ["+1 415 555 2671", "+14155552671"],
    ["", ""],
    ["   ", ""],
  ])("%s -> %s", (entrada, esperado) => {
    expect(whatsappDoMembroParaE164(entrada)).toBe(esperado);
  });
});
