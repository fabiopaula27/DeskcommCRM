// Fundo na cor cheia da marca (`bg-accent`, inclusive no hover/foco/aberto) sempre
// leva o texto calculado para ela (`--color-accent-fg`), e os filhos herdam.
// Sem isto, uma marca escura (azul-marinho) deixava item realçado ilegível:
// fundo escuro com texto escuro (busca de produto, escolha de modelo, botões).
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf-8");

describe("texto sobre a cor cheia da marca", () => {
  const bloco = css.slice(css.indexOf("/* ---- texto sobre a cor cheia da marca"));

  it("o bloco existe no fim do arquivo", () => {
    expect(css).toContain("/* ---- texto sobre a cor cheia da marca");
  });

  for (const seletor of [
    ".bg-accent",
    ".hover\\:bg-accent:hover",
    ".focus\\:bg-accent:focus",
    '.data-\\[state\\=open\\]\\:bg-accent[data-state="open"]',
    '.data-\\[state\\=active\\]\\:bg-accent[data-state="active"]',
  ]) {
    it(`cobre ${seletor}`, () => {
      expect(bloco).toContain(seletor);
    });
  }

  it("usa o texto calculado e faz os filhos herdarem", () => {
    expect(bloco).toContain("color: var(--color-accent-fg)");
    expect(bloco).toMatch(/\*\s*\{[^}]*color:\s*inherit/);
  });
});
