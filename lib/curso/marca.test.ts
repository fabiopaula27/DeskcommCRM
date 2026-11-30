import { describe, expect, it } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";

import { aplicarMarca } from "./marca";

const HTML =
  '<html><head><title>Curso AtendeMax</title></head><body>' +
  '<a class="brand" href="/curso"><span class="brand-mark">A</span><span class="brand-name">AtendeMax</span><span class="brand-badge">CURSO</span></a>' +
  "<h1>Aprenda o AtendeMax tela por tela.</h1><p>Feito com DeskComm e Deskcomm.</p></body></html>";

describe("aplicarMarca", () => {
  it("troca o nome do produto pelo da marca, em todo lugar", () => {
    const r = aplicarMarca(HTML, { nome: "SOLUTCRM", logoUrl: null, accent: null });
    expect(r).not.toMatch(/AtendeMax|DeskComm|Deskcomm/);
    expect(r).toContain("<title>Curso SOLUTCRM</title>");
    expect(r).toContain("Aprenda o SOLUTCRM tela por tela.");
  });

  it("com logo, o selo e o nome do topo viram a imagem", () => {
    const r = aplicarMarca(HTML, { nome: "SOLUTCRM", logoUrl: "https://x/logo.png", accent: null });
    expect(r).toContain('<img class="brand-logo" src="https://x/logo.png" alt="SOLUTCRM"');
    expect(r).not.toContain('class="brand-mark"');
    expect(r).toContain('class="brand-badge">CURSO');
  });

  it("sem logo, tira o selo A e mantém o nome", () => {
    const r = aplicarMarca(HTML, { nome: "SOLUTCRM", logoUrl: null, accent: null });
    expect(r).not.toContain('class="brand-mark"');
    expect(r).toContain('<span class="brand-name">SOLUTCRM</span>');
  });

  it("escapa nome e URL da logo", () => {
    const r = aplicarMarca(HTML, { nome: "A&B <x>", logoUrl: 'https://x/a".png', accent: null });
    expect(r).toContain("A&amp;B &lt;x&gt;");
    expect(r).toContain('src="https://x/a&quot;.png"');
    expect(r).not.toContain("<x>");
  });

  it("cor da marca em #hex vira as cores do curso; valor inválido é ignorado", () => {
    expect(aplicarMarca(HTML, { nome: "S", logoUrl: null, accent: "#7c3aed" })).toContain(
      "<style>:root{--accent:#7c3aed;--green:#7c3aed}</style></head>",
    );
    expect(aplicarMarca(HTML, { nome: "S", logoUrl: null, accent: "red;}body{x" })).not.toContain("<style>:root");
  });
});

describe("curso é público", () => {
  it("abre sem login nas três línguas e nos arquivos; o resto não", () => {
    for (const p of ["/curso", "/curso/", "/curso/en", "/curso/es", "/curso/assets/app.js", "/curso/assets/fonts/a.woff2"]) {
      expect(isPublicPath(p), p).toBe(true);
    }
    expect(isPublicPath("/curso/outra")).toBe(false);
  });
});
