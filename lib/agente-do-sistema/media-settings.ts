import { z } from "zod";

export const TIPOS_DE_MIDIA = ["foto", "documento"] as const;
export type TipoDeMidia = (typeof TIPOS_DE_MIDIA)[number];

export const ORIGENS = ["equipe", "lead", "ambos"] as const;
export type Origem = (typeof ORIGENS)[number];

export const INSTRUCAO_MAX = 2000;

export type ConfigDeMidia = {
  ativo: boolean;
  origem: Origem;
  instrucao: string;
  exemplo_path: string | null;
};
export type MediaSettings = Partial<Record<TipoDeMidia, ConfigDeMidia>>;

const configDeMidiaSchema = z
  .object({
    ativo: z.boolean(),
    origem: z.enum(ORIGENS).default("equipe"),
    instrucao: z.string().max(INSTRUCAO_MAX).default(""),
    exemplo_path: z.string().max(500).nullable().default(null),
  })
  .strict();

export const mediaSettingsSchema = z
  .object({ foto: configDeMidiaSchema, documento: configDeMidiaSchema })
  .partial()
  .strict();

/**
 * Lê o jsonb gravado (que pode ter lixo, chave de versão futura ou estar vazio)
 * e devolve sempre um objeto bem-formado. Nunca lança: o runtime e a tela
 * chamam isto em cima de dado de banco.
 */
export function normalizarMediaSettings(bruto: unknown): MediaSettings {
  const saida: MediaSettings = {};
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return saida;
  for (const tipo of TIPOS_DE_MIDIA) {
    const c = (bruto as Record<string, unknown>)[tipo];
    if (!c || typeof c !== "object" || Array.isArray(c)) continue;
    const r = c as Record<string, unknown>;
    saida[tipo] = {
      ativo: r.ativo === true,
      origem: (ORIGENS as readonly unknown[]).includes(r.origem) ? (r.origem as Origem) : "equipe",
      instrucao: typeof r.instrucao === "string" ? r.instrucao.slice(0, INSTRUCAO_MAX) : "",
      exemplo_path: typeof r.exemplo_path === "string" && r.exemplo_path ? r.exemplo_path : null,
    };
  }
  return saida;
}

export const BUCKET_DO_EXEMPLO = "internal-media";
export const EXEMPLO_MAX_BYTES = 10 * 1024 * 1024;

export const MIMES_DO_EXEMPLO: Record<TipoDeMidia, Record<string, string>> = {
  foto: { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" },
  documento: { "application/pdf": "pdf" },
};

export function prefixoDoExemplo(orgId: string, agenteId: string): string {
  return `${orgId}/system-agents/${agenteId}/`;
}

/** O caminho do exemplo é gravável pelo PATCH: só vale dentro da pasta do próprio agente. */
export function exemploPertenceAoAgente(path: string, orgId: string, agenteId: string): boolean {
  return path.startsWith(prefixoDoExemplo(orgId, agenteId)) && !path.includes("..");
}

/** MIME pelos primeiros bytes (JPEG, PNG, WebP, PDF) — `null` para qualquer outra coisa. */
export function mimeDosBytes(b: Uint8Array): string | null {
  const ate = (...v: number[]) => v.every((x, i) => b[i] === x);
  if (ate(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (ate(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (ate(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return "image/webp";
  }
  if (ate(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  return null;
}

/**
 * Tipo configurável de uma mensagem com mídia — o MESMO recorte que
 * `buildNativeMediaParts` sabe anexar: foto = `type='image'` + `image/*`;
 * documento = `type='document'` + `application/pdf` (outros documentos não
 * chegam ao modelo como arquivo, então não há o que configurar para eles).
 */
export function tipoDaMidia(type: string | null | undefined, mime: string | null | undefined): TipoDeMidia | null {
  const m = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  if (type === "image" && m.startsWith("image/")) return "foto";
  if (type === "document" && m === "application/pdf") return "documento";
  return null;
}

/** inbound = lead; outbound (enviada pelo CRM ou eco `fromMe` do celular) = equipe. */
export function origemAceita(origem: Origem, direction: string): boolean {
  if (origem === "ambos") return direction === "inbound" || direction === "outbound";
  return origem === "lead" ? direction === "inbound" : direction === "outbound";
}

/** Nenhum tipo configurado: agente anterior à v2 — mantém o comportamento antigo (lê toda mídia). */
export function semConfiguracaoDeMidia(s: MediaSettings): boolean {
  return TIPOS_DE_MIDIA.every((t) => s[t] === undefined);
}

/** O agente aceita arquivo da equipe de ALGUM tipo — só então mensagem da equipe o acorda. */
export function tiposQueAcordamComEquipe(s: MediaSettings): TipoDeMidia[] {
  return TIPOS_DE_MIDIA.filter((t) => s[t]?.ativo === true && origemAceita(s[t]!.origem, "outbound"));
}
