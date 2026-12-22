import type { Permissoes } from "./config";

export { inicioDoDia } from "@/lib/notifications/push-de-venda";

/** Janela em que uma mudança feita por pessoa faz o agente recuar. */
export const JANELA_MUDANCA_HUMANA_MS = 10 * 60_000;

/** Nunca entram no conjunto do agente: ele não envia nem apaga. */
export const FERRAMENTAS_PROIBIDAS: readonly string[] = [
  "crm_send_whatsapp_message",
  "crm_start_conversation_and_send",
  "send_message",
];

const PADRAO_PROIBIDO = /send|enviar|delete|archive|apagar/;

const LEITURAS = ["crm_get_lead", "crm_list_stages", "crm_list_tags"];

const POR_PERMISSAO: Record<keyof Permissoes, string[]> = {
  mover_etapa: ["crm_move_lead_stage"],
  etiquetas: ["crm_manage_tags"],
  campos: ["crm_update_lead", "crm_propose_lead_fields_from_document"],
  nota: ["registrar_nota"],
  responsavel: ["crm_assign_conversation"],
  tarefa: ["criar_tarefa"],
  central: ["abrir_aviso_central"],
  ganho_perda: [],
  // Avaliar é do cron de avaliação, não de uma ferramenta do turno.
  avaliar: [],
};

function proibida(nome: string): boolean {
  return FERRAMENTAS_PROIBIDAS.includes(nome) || PADRAO_PROIBIDO.test(nome);
}

export function ferramentasPermitidas(p: Permissoes): string[] {
  const nomes = [...LEITURAS];
  for (const chave of Object.keys(POR_PERMISSAO) as (keyof Permissoes)[]) {
    if (p[chave]) nomes.push(...POR_PERMISSAO[chave]);
  }
  return nomes.filter((n) => !proibida(n));
}

/**
 * Os desfechos que gastam o limite diário — no worker e no resumo da tela, a
 * MESMA lista. `erro` fica fora: um erro sem escrita é re-tentado pela fila, e
 * contá-lo deixaria cinco re-tentativas de uma mensagem comerem o dia.
 * `avaliacao` conta: é uma chamada ao modelo como as outras (cron
 * `avaliar-atendimento`) e divide o mesmo teto do agente.
 */
export const DESFECHOS_QUE_CONTAM_NO_LIMITE = ["agiu", "nada_a_fazer", "avaliacao"] as const;

/**
 * `erro` que CONTA: a avaliação que o modelo respondeu fora do formato foi
 * cobrada pelo provedor e não é re-tentada (fecha a conversa). Sem lead, sem
 * mensagens ou falha antes do modelo seguem fora — não houve chamada paga.
 * Literal (não importa de `avaliacao.ts`, que importa daqui).
 */
export const MOTIVOS_DE_ERRO_QUE_CONTAM_NO_LIMITE = ["avaliacao_invalida"] as const;

export function contaNoLimite(outcome: string, reason: string | null): boolean {
  if ((DESFECHOS_QUE_CONTAM_NO_LIMITE as readonly string[]).includes(outcome)) return true;
  return outcome === "erro" && reason !== null && (MOTIVOS_DE_ERRO_QUE_CONTAM_NO_LIMITE as readonly string[]).includes(reason);
}

/** O mesmo filtro em PostgREST (`.or(...)`), para a tela. */
export const FILTRO_POSTGREST_CONTA_NO_LIMITE =
  `outcome.in.(${DESFECHOS_QUE_CONTAM_NO_LIMITE.join(",")}),` +
  `and(outcome.eq.erro,reason.in.(${MOTIVOS_DE_ERRO_QUE_CONTAM_NO_LIMITE.join(",")}))`;

export function dentroDoLimite(execucoesHoje: number, limite: number): boolean {
  return execucoesHoje < limite;
}

export interface AtividadeRecente {
  tipo: "etapa" | "etiqueta";
  ator: "usuario" | "agente" | "sistema" | null;
  em: string;
}

export function mudancaHumanaRecente(
  atividades: AtividadeRecente[],
  campo: "etapa" | "etiqueta",
  agora: Date,
): boolean {
  const corte = agora.getTime() - JANELA_MUDANCA_HUMANA_MS;
  return atividades.some((a) => {
    if (a.tipo !== campo || a.ator === "agente" || a.ator === "sistema") return false;
    const t = Date.parse(a.em);
    return Number.isFinite(t) && t >= corte && t <= agora.getTime();
  });
}

export function podeMoverPara(
  etapa: { pipeline_id: string; kind: "open" | "won" | "lost" },
  agente: { pipeline_ids: string[]; permissions: Permissoes },
): { ok: true } | { ok: false; motivo: "outro_funil" | "ganho_perda_sem_permissao" } {
  if (!agente.pipeline_ids.includes(etapa.pipeline_id)) return { ok: false, motivo: "outro_funil" };
  if (etapa.kind !== "open" && !agente.permissions.ganho_perda) {
    return { ok: false, motivo: "ganho_perda_sem_permissao" };
  }
  return { ok: true };
}
