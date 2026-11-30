/**
 * O curso público (/curso) com a marca do CRM: nome, logo do login e cor.
 * PURO: recebe o HTML pronto do curso e a marca, devolve o HTML final.
 */
export type MarcaDoCurso = { nome: string; logoUrl: string | null; accent: string | null };

const NOMES_ANTIGOS = /AtendeMax|DeskComm|Deskcomm/g;
const HEX = /^#[0-9a-fA-F]{3,8}$/;

function escapar(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function aplicarMarca(html: string, marca: MarcaDoCurso): string {
  const nome = escapar(marca.nome);
  const topo = marca.logoUrl
    ? `<img class="brand-logo" src="${escapar(marca.logoUrl)}" alt="${nome}" style="height:32px;width:auto;max-width:150px;object-fit:contain">`
    : `<span class="brand-name">${nome}</span>`;
  let r = html.replace(/<span class="brand-mark">[^<]*<\/span><span class="brand-name">[^<]*<\/span>/, topo);
  r = r.replace(NOMES_ANTIGOS, nome);
  if (marca.accent && HEX.test(marca.accent)) {
    r = r.replace("</head>", `<style>:root{--accent:${marca.accent};--green:${marca.accent}}</style></head>`);
  }
  return r;
}
