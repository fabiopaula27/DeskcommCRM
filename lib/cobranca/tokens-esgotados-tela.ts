/**
 * O que a TELA diz quando uma chamada de IA é recusada pela cota de tokens do
 * plano (402 `tokens_esgotados`, `lib/ai/chamada-medida.ts`). Sem nada de
 * servidor: usado por componentes de cliente. Traduzido pelo dicionário.
 */
export const CODIGO_TOKENS_ESGOTADOS = "tokens_esgotados";

export const MENSAGEM_TOKENS_ESGOTADOS_TELA =
  "Os tokens de IA do seu plano acabaram. Contrate mais em Serviços › Contratar serviços.";

/** A mensagem a mostrar para um erro de IA: a clara quando é cota, a da API no resto. */
export function mensagemDeErroDaIa(
  codigo: string | null | undefined,
  mensagemDaApi: string,
  t: (texto: string) => string,
): string {
  return codigo === CODIGO_TOKENS_ESGOTADOS ? t(MENSAGEM_TOKENS_ESGOTADOS_TELA) : mensagemDaApi;
}
