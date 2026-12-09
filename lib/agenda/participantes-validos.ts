/**
 * Reconcilia os participantes escolhidos com o que a rota aceita.
 *
 * A rota recusa o contato principal como extra e recusa grupo em serviço. A
 * tela limpa o estado nos gestos que invalidam a escolha (troca de principal
 * ou de tipo) e, por garantia, o corpo do POST passa por `paraEnvio`.
 */
export interface ParticipantesEscolhidos {
  contatos: Array<{ id: string; nome: string; email: string | null }>;
  usuarios: Array<{ id: string; nome: string }>;
}

export const SEM_PARTICIPANTES: ParticipantesEscolhidos = { contatos: [], usuarios: [] };

/** Novo principal: sai da lista de extras; principal vazio (pessoal) esvazia tudo. */
export function aoMudarPrincipal(
  atual: ParticipantesEscolhidos,
  novoPrincipalId: string,
): ParticipantesEscolhidos {
  if (!novoPrincipalId) return SEM_PARTICIPANTES;
  if (!atual.contatos.some((c) => c.id === novoPrincipalId)) return atual;
  return { ...atual, contatos: atual.contatos.filter((c) => c.id !== novoPrincipalId) };
}

/** Os dois campos do corpo do POST — `undefined` fora do grupo. */
export function paraEnvio(
  p: ParticipantesEscolhidos,
  { principalId, servico }: { principalId: string; servico: boolean },
): { extra_contact_ids?: string[]; team_user_ids?: string[] } {
  if (servico || !principalId) return {};
  const contatos = p.contatos.map((c) => c.id).filter((id) => id !== principalId);
  const usuarios = p.usuarios.map((u) => u.id);
  return {
    extra_contact_ids: contatos.length ? contatos : undefined,
    team_user_ids: usuarios.length ? usuarios : undefined,
  };
}
