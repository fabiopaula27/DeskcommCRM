/**
 * O `llmOverride` do seam para um agente publicado — o ponto único que leva a
 * flag da IA padrão junto com provider/credencial a todo call site.
 */
export function llmOverrideDoAgente(a: {
  provider: string;
  credentialId: string | null;
  usaIaPadrao?: boolean;
}): { provider: string; credentialId: string | null; iaPadrao?: boolean } {
  return {
    provider: a.provider,
    credentialId: a.credentialId,
    ...(a.usaIaPadrao === true ? { iaPadrao: true } : {}),
  };
}
