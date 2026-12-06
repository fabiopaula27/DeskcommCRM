/**
 * Serve um curso (cliente ou equipe) com a marca em vigor. Nunca lança: sem marca
 * legível, o curso sai com o nome padrão do produto e as cores dele.
 */
import { logoDoLogin } from "@/lib/branding/logo-do-login";
import { marcaDaSaida } from "@/lib/branding/saida";

import { aplicarMarca, type MarcaDoCurso } from "./marca";
import { HTML_CLIENTE } from "./paginas/cliente";
import { HTML_EQUIPE } from "./paginas/equipe";

export type PublicoDoCurso = "cliente" | "equipe";

/** As páginas vêm como módulo (não arquivo lido do disco): o build standalone só leva o que é importado. */
const PAGINAS: Record<PublicoDoCurso, string> = { cliente: HTML_CLIENTE, equipe: HTML_EQUIPE };

async function marcaEmVigor(): Promise<MarcaDoCurso> {
  try {
    const [marca, logo] = await Promise.all([marcaDaSaida(null), logoDoLogin().catch(() => null)]);
    return { nome: marca.nome || "SOLUTCRM", logoUrl: logo || marca.logoUrl || null, accent: marca.accent ?? null };
  } catch {
    return { nome: "SOLUTCRM", logoUrl: null, accent: null };
  }
}

export async function servirCurso(publico: PublicoDoCurso): Promise<Response> {
  const html = PAGINAS[publico];
  const marca = await marcaEmVigor();
  return new Response(aplicarMarca(html, marca), {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}
