/**
 * Até quantos dias depois do fato cada plataforma aceita a conversão. A Meta
 * recusa acima de 7 (`meta/conversions.ts`, IDADE_MAXIMA_MS); o Google Ads
 * aceita conversão offline até 90 dias do clique. Fora disso o envio vira falha
 * PERMANENTE — então nem o backfill de nascimentos nem o reenvio em lote mandam.
 */
const DIA_MS = 24 * 60 * 60 * 1000;

export const PRAZO_DA_PLATAFORMA_DIAS = { meta_ads: 7, google_ads: 90 } as const;

/** `true` quando a plataforma ainda aceita; plataforma desconhecida ou data ilegível = não julga. */
export function dentroDoPrazoDaPlataforma(
  plataforma: string | null | undefined,
  ocorridoEm: string | null | undefined,
  agora: Date = new Date(),
): boolean {
  const dias = PRAZO_DA_PLATAFORMA_DIAS[plataforma as keyof typeof PRAZO_DA_PLATAFORMA_DIAS];
  const t = ocorridoEm ? Date.parse(ocorridoEm) : Number.NaN;
  if (dias === undefined || !Number.isFinite(t)) return true;
  return agora.getTime() - t <= dias * DIA_MS;
}
