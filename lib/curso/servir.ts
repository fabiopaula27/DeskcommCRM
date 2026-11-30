/**
 * Serve uma língua do curso com a marca em vigor. Nunca lança: sem marca
 * legível, o curso sai com o nome padrão do produto e as cores dele.
 */
import { logoDoLogin } from "@/lib/branding/logo-do-login";
import { marcaDaSaida } from "@/lib/branding/saida";

import { aplicarMarca, type MarcaDoCurso } from "./marca";
import { HTML_EN } from "./paginas/en";
import { HTML_ES } from "./paginas/es";
import { HTML_PT } from "./paginas/pt";

export type IdiomaDoCurso = "pt" | "en" | "es";

/** As páginas vêm como módulo (não arquivo lido do disco): o build standalone só leva o que é importado. */
const PAGINAS: Record<IdiomaDoCurso, string> = { pt: HTML_PT, en: HTML_EN, es: HTML_ES };

async function marcaEmVigor(): Promise<MarcaDoCurso> {
  try {
    const [marca, logo] = await Promise.all([marcaDaSaida(null), logoDoLogin().catch(() => null)]);
    return { nome: marca.nome || "SOLUTCRM", logoUrl: logo || marca.logoUrl || null, accent: marca.accent ?? null };
  } catch {
    return { nome: "SOLUTCRM", logoUrl: null, accent: null };
  }
}

export async function servirCurso(idioma: IdiomaDoCurso): Promise<Response> {
  const html = PAGINAS[idioma];
  const marca = await marcaEmVigor();
  return new Response(aplicarMarca(html, marca), {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}
