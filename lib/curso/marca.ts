/**
 * O curso público (/curso) com a marca do CRM: nome, logo do login e cor.
 * PURO: recebe o HTML pronto do curso e a marca, devolve o HTML final.
 */
import { melhorFrenteSobre } from "@/lib/branding/contraste";

export type MarcaDoCurso = { nome: string; logoUrl: string | null; accent: string | null };

const NOMES_ANTIGOS = /AtendeMax|DeskComm|Deskcomm/g;
const HEX = /^#[0-9a-fA-F]{3,8}$/;

function escapar(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const DADOS = /(<script id="dados" type="application\/json">)([\s\S]*?)(<\/script>)/;
// A casca do gerador (curso/site/pagina.html): selo D + nome, com espaço entre os dois.
const LOGO_DO_GERADOR = /<span class="marca-d"[^>]*>[^<]*<\/span>\s*<span class="marca-nome">[^<]*<\/span>/;

// Dentro de #dados o texto é lido por JSON.parse (entidade HTML NÃO é decodificada): escapa como JSON.
function nomeParaJson(nome: string): string {
  return JSON.stringify(nome).slice(1, -1).replace(/</g, "\\u003c");
}

function injetarEstilo(html: string, estilo: string): string {
  if (html.includes("</head>")) return html.replace("</head>", `${estilo}</head>`);
  const ultimo = html.lastIndexOf("</style>");
  if (ultimo >= 0) return html.slice(0, ultimo + 8) + estilo + html.slice(ultimo + 8);
  return html + estilo;
}

// Texto sobre a cor da marca: legível nos dois temas (o escuro define --sobre-oliva escuro).
function frenteSobre(accent: string): string {
  try {
    return melhorFrenteSobre(accent);
  } catch {
    return "#ffffff";
  }
}

export function aplicarMarca(html: string, marca: MarcaDoCurso): string {
  const nome = escapar(marca.nome);
  const img = `<img class="brand-logo" src="${escapar(marca.logoUrl ?? "")}" alt="${nome}" style="height:32px;width:auto;max-width:150px;object-fit:contain">`;
  const topo = marca.logoUrl ? img : `<span class="brand-name">${nome}</span>`;
  const topoDoGerador = marca.logoUrl ? img : `<span class="marca-nome">${nome}</span>`;
  let r = html.replace(/<span class="brand-mark">[^<]*<\/span><span class="brand-name">[^<]*<\/span>/, () => topo);
  r = r.replace(LOGO_DO_GERADOR, () => topoDoGerador);
  const m = DADOS.exec(r);
  if (m) {
    const antes = r.slice(0, m.index).replace(NOMES_ANTIGOS, () => nome);
    const depois = r.slice(m.index + m[0].length).replace(NOMES_ANTIGOS, () => nome);
    const json = (m[2] ?? "").replace(NOMES_ANTIGOS, () => nomeParaJson(marca.nome));
    r = antes + (m[1] ?? "") + json + (m[3] ?? "") + depois;
  } else {
    r = r.replace(NOMES_ANTIGOS, () => nome);
  }
  if (marca.accent && HEX.test(marca.accent)) {
    const a = marca.accent;
    // :root:root:root = (0,3,0): vence o tema escuro do curso (:root[data-theme="dark"] e o media query, (0,2,0)).
    const regra = `:root:root:root{--accent:${a};--green:${a};--oliva:${a};--oliva-forte:color-mix(in srgb,${a} 85%,black);--oliva-suave:color-mix(in srgb,${a} 16%,transparent);--sobre-oliva:${frenteSobre(a)}}`;
    r = injetarEstilo(r, `<style>${regra}</style>`);
  }
  return r;
}
