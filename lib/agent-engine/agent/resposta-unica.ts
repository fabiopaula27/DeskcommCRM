/**
 * Resposta única de cobertura (alerta de lead sem resposta): o cron enfileira um
 * `inbound_turn` com `resposta_unica_de_cobertura: true` quando o atendente humano
 * não respondeu no prazo. Esse turno pode responder com a conversa em handoff, mas
 * NÃO muda o CRM: só envia a resposta e consulta. Sem etapa, atribuição, handoff,
 * caso, agenda, follow-up ou nota — por lista de PERMITIDAS, nunca de proibidas,
 * para que ferramenta nova (inclusive do catálogo MCP) fique de fora por padrão.
 */

export const FERRAMENTAS_DA_RESPOSTA_UNICA: readonly string[] = Object.freeze([
  'send_message',
  'search_knowledge',
  'get_lead_context',
  'get_lead_note',
  'read_skill_reference',
]);

const PERMITIDAS = new Set(FERRAMENTAS_DA_RESPOSTA_UNICA);

export function filtrarParaRespostaUnica<T extends { name: string }>(tools: T[]): T[] {
  return tools.filter((t) => PERMITIDAS.has(t.name));
}

/** Mesmo filtro para o registro `nome → ferramenta` que o turno monta. */
export function filtrarRegistroParaRespostaUnica<V>(tools: Record<string, V>): Record<string, V> {
  return Object.fromEntries(Object.entries(tools).filter(([nome]) => PERMITIDAS.has(nome)));
}

/** Só `true` literal liga — payload é dado de fila, não confiar em truthy. */
export function ehRespostaUnicaDeCobertura(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as Record<string, unknown>).resposta_unica_de_cobertura === true
  );
}
