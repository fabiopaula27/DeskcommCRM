/**
 * O que as TELAS (componentes de cliente) precisam da IA padrão da instalação —
 * sem nada de servidor. Spec 2026-12-29-ia-padrao-da-organizacao.
 */
import { PROVEDORES } from "@/lib/ai/pontos/provedores";

/** Valor-sentinela do seletor de empresa de IA para "Padrão da organização". */
export const OPCAO_IA_PADRAO = "__ia_padrao__";

/** "Anthropic (Claude) · claude-sonnet-4-6" — o que a linha "IA fornecida pelo seu plano" mostra. */
export function rotuloDaIaPadrao(ia: { provider: string; model: string }): string {
  const provedor = PROVEDORES.find((p) => p.id === ia.provider)?.rotulo ?? ia.provider;
  return `${provedor} · ${ia.model}`;
}
