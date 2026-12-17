/**
 * LEAD SEM RESPOSTA — a regra pura, sem banco.
 *
 * Decide se a espera de um lead (a conversa cuja última fala é DELE) já passou
 * do prazo da organização (`settings.routing.lead_sem_resposta_minutes`) e o
 * que ainda falta fazer: avisar o atendente responsável e, opcionalmente, deixar
 * a IA responder uma vez.
 *
 * ## Como o prazo conta
 *
 * A partir da ÂNCORA: a primeira mensagem de entrada depois da última saída. Se
 * o lead manda três mensagens seguidas, o relógio é o da primeira — nenhuma
 * reinicia a contagem. Se a última mensagem é nossa, não há espera.
 *
 * ## O que a marca guarda
 *
 * `MarcaDaEspera` vive em `conversations.metadata` e diz qual âncora já foi
 * tratada. Marca de outra âncora é de uma espera que já acabou (alguém
 * respondeu): não vale, e a espera nova começa do zero. `tentativas_*` limitam
 * a insistência quando o envio falha repetidas vezes.
 *
 * Quem decide se a IA responde é a configuração, lida por quem chama; aqui
 * `precisaResposta` só diz que a resposta ainda não aconteceu.
 */

/** Quantas vezes o cron tenta alertar/responder a mesma espera antes de desistir. */
export const MAX_TENTATIVAS_ESPERA = 3;

export interface MarcaDaEspera {
  mensagem_id: string;
  alertado_em?: string;
  ia_respondeu_em?: string;
  tentativas_alerta?: number;
  tentativas_resposta?: number;
}

export interface MensagemDaEspera {
  id: string;
  direcao: "in" | "out";
  criada_em: string;
}

export interface ConversaDaEspera {
  status: string;
  is_group: boolean;
  archived: boolean;
  contato_bloqueado: boolean;
  responsavel_user_id: string | null;
  marca: MarcaDaEspera | null;
}

export type AvaliacaoDaEspera =
  | { tipo: "fora" }
  | { tipo: "aguardando" }
  | { tipo: "vencida"; ancoraId: string; precisaAlerta: boolean; precisaResposta: boolean };

const STATUS_ATIVOS = new Set(["open", "pending", "claimed", "ai_handling"]);

function epoch(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : Number.NaN;
}

export function avaliarEspera(input: {
  conversa: ConversaDaEspera;
  mensagens: readonly MensagemDaEspera[];
  agora: Date;
  prazoMin: number;
}): AvaliacaoDaEspera {
  const { conversa, agora, prazoMin } = input;
  if (
    !conversa.responsavel_user_id ||
    conversa.is_group ||
    conversa.archived ||
    conversa.contato_bloqueado ||
    !STATUS_ATIVOS.has(conversa.status)
  ) {
    return { tipo: "fora" };
  }

  const ordenadas = [...input.mensagens]
    .filter((m) => Number.isFinite(epoch(m.criada_em)))
    .sort((a, b) => epoch(a.criada_em) - epoch(b.criada_em));
  const ultima = ordenadas[ordenadas.length - 1];
  if (!ultima || ultima.direcao !== "in") return { tipo: "fora" };

  let i = ordenadas.length - 1;
  while (i > 0 && ordenadas[i - 1]!.direcao === "in") i--;
  const ancora = ordenadas[i]!;

  if (agora.getTime() - epoch(ancora.criada_em) < prazoMin * 60_000) {
    return { tipo: "aguardando" };
  }

  const marca = conversa.marca && conversa.marca.mensagem_id === ancora.id ? conversa.marca : null;
  const precisaAlerta =
    !marca?.alertado_em && (marca?.tentativas_alerta ?? 0) < MAX_TENTATIVAS_ESPERA;
  const precisaResposta =
    !marca?.ia_respondeu_em && (marca?.tentativas_resposta ?? 0) < MAX_TENTATIVAS_ESPERA;
  return { tipo: "vencida", ancoraId: ancora.id, precisaAlerta, precisaResposta };
}

export const TEMPLATE_PADRAO = "Olá, {atendente}! {cliente} está esperando resposta há {minutos} min: {link}";

/** Monta o texto do alerta; template ausente ou em branco usa o padrão. */
export function renderAlerta(
  template: string | null,
  vars: { atendente: string; cliente: string; minutos: number; link: string },
): string {
  const base = template && template.trim() ? template : TEMPLATE_PADRAO;
  const valores: Record<string, string> = {
    atendente: vars.atendente,
    cliente: vars.cliente,
    minutos: String(vars.minutos),
    link: vars.link,
  };
  return base.replace(/\{(atendente|cliente|minutos|link)\}/g, (_m, k: string) => valores[k] ?? "");
}
