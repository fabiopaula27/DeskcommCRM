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

// Todo <script> inline: o #dados (JSON) e o do app (JS). Dentro dele o texto é código, não HTML.
const SCRIPT_INLINE = /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g;
// A casca do gerador (curso/site/pagina.html): selo D + nome, com espaço entre os dois.
const LOGO_DO_GERADOR = /<span class="marca-d"[^>]*>[^<]*<\/span>\s*<span class="marca-nome">[^<]*<\/span>/;

// Dentro de <script> o nome cai numa string JS ('...', "..." ou `...`) ou no JSON de #dados, e
// entidade HTML ali NÃO é decodificada. Escape de JSON, mais o que fecharia a tag ou a string:
// "<" (um "</script>" fecharia o script), aspas simples, crase, "$", "&", ">" e os separadores
// de linha. Todos viram \uXXXX, que vale igual em string JS e em JSON.
function nomeParaScript(nome: string): string {
  return JSON.stringify(nome)
    .slice(1, -1)
    .replace(/[<>&'`$\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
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
  // Fora de <script>: HTML escapado. Dentro: string JS segura (nomeParaScript).
  const noScript = nomeParaScript(marca.nome);
  let fim = 0;
  let saida = "";
  for (const m of r.matchAll(SCRIPT_INLINE)) {
    const inicio = m.index ?? 0;
    saida += r.slice(fim, inicio).replace(NOMES_ANTIGOS, () => nome);
    saida += (m[1] ?? "") + (m[2] ?? "").replace(NOMES_ANTIGOS, () => noScript) + (m[3] ?? "");
    fim = inicio + m[0].length;
  }
  r = saida + r.slice(fim).replace(NOMES_ANTIGOS, () => nome);
  if (marca.accent && HEX.test(marca.accent)) {
    const a = marca.accent;
    // :root:root:root = (0,3,0): vence o tema escuro do curso (:root[data-theme="dark"] e o media query, (0,2,0)).
    const regra = `:root:root:root{--accent:${a};--green:${a};--oliva:${a};--oliva-forte:color-mix(in srgb,${a} 85%,black);--oliva-suave:color-mix(in srgb,${a} 16%,transparent);--sobre-oliva:${frenteSobre(a)}}`;
    r = injetarEstilo(r, `<style>${regra}</style>`);
  }
  return r;
}
