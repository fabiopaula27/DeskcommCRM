/**
 * A escolha INICIAL de um seletor de conexão: o que já estava salvo vence; sem
 * nada salvo, vem a conexão principal da organização (se houver); senão, vazio.
 *
 * Só PRÉ-seleciona: quem chama não grava — a pessoa ainda precisa salvar. E
 * nunca sobrepõe uma escolha existente.
 */
export function escolhaInicialDoCanal(
  salvo: string | null | undefined,
  canais: ReadonlyArray<{ id: string; isPrincipal?: boolean }>,
): string {
  if (salvo) return salvo;
  return canais.find((c) => c.isPrincipal)?.id ?? "";
}
