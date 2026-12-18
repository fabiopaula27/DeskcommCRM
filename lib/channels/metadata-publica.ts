/**
 * A lista de canais é de QUALQUER membro (seletor do inbox, barra lateral, topo),
 * e o `metadata` do canal guarda configuração que não é de todo mundo — a lista
 * de números de teste da IA (`ai_test_phone_numbers`) e o que mais entrar ali.
 * Daqui sai só o que a tela usa: `disabled` (o selo "Pausado", #2318) e
 * `social_platform` (Instagram ou Facebook), que escolhe o ícone da conta
 * social — sem ele, toda conta da Meta aparecia como um balão genérico.
 */
const PLATAFORMAS_SOCIAIS = new Set(["instagram", "facebook"]);

export function semConfiguracaoInterna<T extends { metadata?: unknown }>(canal: T): T {
  const m = canal.metadata as Record<string, unknown> | null | undefined;
  const plataforma = m?.social_platform;
  return {
    ...canal,
    metadata: {
      disabled: m?.disabled === true,
      ...(typeof plataforma === "string" && PLATAFORMAS_SOCIAIS.has(plataforma)
        ? { social_platform: plataforma }
        : {}),
    },
  };
}
