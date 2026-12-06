import { existsSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { describe, expect, it } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";

import { melhorFrenteSobre } from "@/lib/branding/contraste";

import { aplicarMarca } from "./marca";
import { HTML_CLIENTE } from "./paginas/cliente";
import { HTML_EQUIPE } from "./paginas/equipe";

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
      "<style>:root:root:root{--accent:#7c3aed;--green:#7c3aed;--oliva:#7c3aed;",
    );
    expect(aplicarMarca(HTML, { nome: "S", logoUrl: null, accent: "red;}body{x" })).not.toContain("<style>:root");
  });
});

const CASCA =
  '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Curso DeskComm</title>' +
  "<style>:root{--oliva:#506d48;--oliva-forte:#41573b;--marca:#c2602a}</style>" +
  '<a class="marca" href="#inicio">\n      <span class="marca-d" aria-hidden="true">D</span>\n      <span class="marca-nome">DeskComm</span>\n      <span class="marca-selo">Curso</span>\n    </a>' +
  '<script id="dados" type="application/json">{"t":"Deskcomm em ação"}</script>';

const RE_DADOS = /<script id="dados" type="application\/json">([\s\S]*?)<\/script>/;

function dados(html: string): unknown {
  return JSON.parse(html.match(RE_DADOS)?.[1] ?? "null");
}

describe("aplicarMarca na casca do curso gerado", () => {
  it("com logo, troca o selo D e o nome pela imagem", () => {
    const r = aplicarMarca(CASCA, { nome: "SOLUT", logoUrl: "https://x/l.png", accent: null });
    expect(r).toContain('<img class="brand-logo"');
    expect(r).not.toContain('class="marca-d"');
    expect(r).not.toContain('class="marca-nome">DeskComm');
    expect(r).toContain('class="marca-selo">Curso');
  });

  it("sem logo, tira o selo D e mantém o nome da marca", () => {
    const r = aplicarMarca(CASCA, { nome: "SOLUT", logoUrl: null, accent: null });
    expect(r).not.toContain('class="marca-d"');
    expect(r).toContain('<span class="marca-nome">SOLUT</span>');
  });

  it("o nome em #dados sai escapado como JSON, não como HTML", () => {
    const r = aplicarMarca(CASCA, { nome: 'Solut & "Cia" <x>', logoUrl: null, accent: null });
    expect(dados(r)).toEqual({ t: 'Solut & "Cia" <x> em ação' });
    const bruto = r.match(RE_DADOS)?.[1] ?? "";
    expect(bruto).not.toContain("</");
    expect(bruto).not.toContain("<");
  });

  it("accent vira --oliva e --oliva-forte, sem tocar --marca, mesmo sem <head>", () => {
    const r = aplicarMarca(CASCA, { nome: "S", logoUrl: null, accent: "#7c3aed" });
    expect(r).toContain("--oliva:#7c3aed");
    expect(r).toContain("--oliva-forte:color-mix(in srgb,#7c3aed 85%,black)");
    expect(r).toContain("--oliva-suave:color-mix(in srgb,#7c3aed 16%,transparent)");
    expect(r).toContain("--marca:#c2602a");
    expect(r).not.toMatch(/--marca:#7c3aed/);
    expect(r.indexOf("--oliva:#7c3aed")).toBeGreaterThan(r.indexOf("--oliva:#506d48"));
    expect(aplicarMarca(CASCA, { nome: "S", logoUrl: null, accent: "red;}x" })).not.toContain("--oliva:red");
  });

  it("a regra injetada vence o tema escuro e põe texto legível sobre a marca", () => {
    const regra = (accent: string) => {
      const r = aplicarMarca(CASCA, { nome: "S", logoUrl: null, accent });
      const ini = r.indexOf("<style>:root:");
      return { seletor: r.slice(ini + 7, r.indexOf("{", ini)), corpo: r.slice(r.indexOf("{", ini), r.indexOf("</style>", ini)) };
    };
    for (const accent of ["#7c3aed", "#f5e642"]) {
      const m = regra(accent);
      expect(m.seletor).toBe(":root:root:root");
      expect(m.corpo).toContain(`--sobre-oliva:${melhorFrenteSobre(accent)}`);
    }
    expect(melhorFrenteSobre("#7c3aed")).not.toBe(melhorFrenteSobre("#f5e642"));
  });

  it("nenhum nome antigo sobra fora de #dados", () => {
    const r = aplicarMarca(CASCA, { nome: "SOLUT", logoUrl: "https://x/l.png", accent: "#7c3aed" });
    expect(r.replace(RE_DADOS, "")).not.toMatch(/AtendeMax|DeskComm|Deskcomm/);
    expect(JSON.stringify(dados(r))).not.toMatch(/AtendeMax|DeskComm|Deskcomm/);
  });
});

describe("curso é público", () => {
  it("abre sem login no curso do cliente e nas fotos dele; o da equipe não", () => {
    for (const p of [
      "/curso",
      "/curso/",
      "/curso/en",
      "/curso/es",
      "/curso/capturas/inbox--x--p1.jpg",
      "/curso/fontes/atkinson-hyperlegible-latin-400-normal.woff2",
    ]) {
      expect(isPublicPath(p), p).toBe(true);
    }
    expect(isPublicPath("/curso/outra")).toBe(false);
    // a capa antiga saiu: /curso/assets não é mais público
    expect(isPublicPath("/curso/assets/app.js")).toBe(false);
    expect(isPublicPath("/curso/fontes/")).toBe(false);
    expect(isPublicPath("/curso/fontes/x.css")).toBe(false);
    expect(isPublicPath("/curso/equipe")).toBe(false);
    expect(isPublicPath("/curso/equipe/capturas/admin-marca--x--p1.jpg")).toBe(false);
  });
});

describe("aplicarMarca na página gerada de verdade (nome com caractere especial)", () => {
  const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
  const NOMES = ["Clínica D'Ávila", "A & B", "X </script><b>y"];

  for (const [publico, pagina] of [
    ["cliente", HTML_CLIENTE],
    ["equipe", HTML_EQUIPE],
  ] as const) {
    for (const nome of NOMES) {
      it(`${publico} com ${JSON.stringify(nome)}: todo script inline compila e o título sai certo`, () => {
        const r = aplicarMarca(pagina, { nome, logoUrl: null, accent: "#0270fe" });
        const scripts = [...r.matchAll(SCRIPT)];
        expect(scripts.length).toBeGreaterThanOrEqual(2);
        for (const [, atributos, corpo] of scripts) {
          if (/type="application\/json"/.test(atributos ?? "")) {
            expect(() => JSON.parse(corpo ?? "")).not.toThrow();
          } else {
            expect(() => new vm.Script(corpo ?? "")).not.toThrow();
          }
          // um "</script>" do nome não pode fechar a tag antes da hora
          expect(corpo).not.toContain("</script");
        }
        expect(r).toContain(`<title>Curso ${escaparHtml(nome)}</title>`);
        expect(r).not.toContain("&amp;amp;");
        if (nome.includes("<")) expect(r.replace(SCRIPT, "")).not.toContain(nome);
        // dentro do script o nome é string JS: entidade HTML ali apareceria literal na tela ("&amp;")
        if (escaparHtml(nome) !== nome) {
          for (const [, , corpo] of scripts) expect(corpo).not.toContain(escaparHtml(nome));
        }
      });
    }
  }

  it("as fontes vêm do próprio CRM (/curso/fontes/), nunca do Google", () => {
    for (const pagina of [HTML_CLIENTE, HTML_EQUIPE]) {
      expect(pagina).not.toMatch(/googleapis|gstatic/);
      const fontes = [...pagina.matchAll(/url\(\/curso\/fontes\/([a-z0-9-]+\.woff2)\)/g)].map((m) => m[1]);
      expect(fontes.length).toBe(6);
      for (const f of fontes) expect(existsSync(path.join("public", "curso", "fontes", f ?? "")), f).toBe(true);
    }
  });

  it("nunca lança, nem com nome vazio ou só de símbolos", () => {
    for (const nome of ["", " ", "${x}`", "\\"]) {
      expect(() => aplicarMarca(HTML_CLIENTE, { nome, logoUrl: null, accent: null })).not.toThrow();
    }
  });
});

function escaparHtml(t: string): string {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
