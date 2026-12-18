import { z } from "zod";

/** Abas do relatório que podem entrar no PDF, na ordem de exibição. */
export const ABAS_DO_PDF = [
  "atendimento",
  "templates",
  "leads",
  "metas",
  "funil",
  "rastreador",
  "ia",
] as const;

export type AbaDoPdf = (typeof ABAS_DO_PDF)[number];

export const ROTULO_DA_ABA: Record<AbaDoPdf, string> = {
  atendimento: "Atendimento",
  templates: "Templates Oficiais",
  leads: "Leads & Vendas",
  metas: "Metas & Produtos",
  funil: "Funil",
  rastreador: "Rastreador",
  ia: "Consumo de IA",
};

/** `null` ou ausente quer dizer todas. */
export const abasSchema = z.array(z.enum(ABAS_DO_PDF)).min(1).nullable();

export function lerAbasDaQuery(
  valor: string | null,
): { ok: true; abas: AbaDoPdf[] } | { ok: false; mensagem: string } {
  if (valor === null || valor === "todas") return { ok: true, abas: [...ABAS_DO_PDF] };
  const chaves = valor
    .split(",")
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  if (chaves.length === 0) return { ok: false, mensagem: "Escolha ao menos uma aba." };
  if (chaves.includes("todas")) {
    return { ok: false, mensagem: "'todas' não pode ser combinada com outras abas." };
  }
  const validas = new Set<string>(ABAS_DO_PDF);
  const invalida = chaves.find((c) => !validas.has(c));
  if (invalida !== undefined) return { ok: false, mensagem: `Aba desconhecida: ${invalida}.` };
  const pedidas = new Set(chaves);
  return { ok: true, abas: ABAS_DO_PDF.filter((a) => pedidas.has(a)) };
}

function dataBr(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}-${m}-${a}`;
}

export function nomeDoArquivoDoRelatorio(marca: string, de: string, ate: string): string {
  const limpa = marca.normalize("NFD").replace(/[^A-Za-z0-9]/g, "");
  const prefixo = limpa.length > 0 ? `${limpa}_` : "";
  return `${prefixo}Relatorio_${dataBr(de)}_a_${dataBr(ate)}.pdf`;
}
