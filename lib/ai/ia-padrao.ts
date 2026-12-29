/**
 * A IA PADRÃO DA INSTALAÇÃO (spec 2026-12-29-ia-padrao-da-organizacao).
 *
 * O revendedor escolhe UM provedor + modelo em /admin/cobranca › IA; todo agente
 * marcado "Padrão da organização" (`usa_ia_padrao`) usa esse par com a CHAVE DA
 * INSTALAÇÃO — por isso conta nos tokens do plano (gate da parte 1).
 *
 * Mora em `platform_config` (duas linhas de texto), escrita só pela rota
 * `/api/v1/admin/cobranca/ia`. Só vale o que está no BANCO: o `.env` não tem
 * leitura aqui (mesma regra de `lib/cobranca/configuracao.ts`).
 *
 * Resolvida A CADA USO, nunca copiada para o agente: trocar o modelo padrão vale
 * no turno seguinte de todos os agentes no padrão. Leitura que falha = "não
 * configurada" (o turno é recusado e a Central avisa) — nunca um modelo de reserva.
 */
import type pg from "pg";

import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/erros-de-orcamento";

export const CHAVE_IA_PADRAO_PROVEDOR = "IA_PADRAO_PROVEDOR";
export const CHAVE_IA_PADRAO_MODELO = "IA_PADRAO_MODELO";

export { OPCAO_IA_PADRAO } from "./ia-padrao-tela";

export interface IaPadrao {
  provider: string;
  model: string;
}

/** As linhas de `platform_config` → o par, ou `null` se faltar qualquer metade. */
export function iaPadraoDasLinhas(
  linhas: ReadonlyArray<{ chave: string; valor: string | null }>,
): IaPadrao | null {
  const de = (chave: string) => linhas.find((l) => l.chave === chave)?.valor?.trim() || null;
  const provider = de(CHAVE_IA_PADRAO_PROVEDOR);
  const model = de(CHAVE_IA_PADRAO_MODELO);
  return provider && model ? { provider, model } : null;
}

const SQL_IA_PADRAO = `select chave, valor from public.platform_config
  where chave in ('${CHAVE_IA_PADRAO_PROVEDOR}', '${CHAVE_IA_PADRAO_MODELO}') and not eh_segredo`;

/** Leitura pelo pool do motor. Nunca lança: erro = `null` (não configurada). */
export async function lerIaPadraoPeloPool(db: Pick<pg.Pool, "query">): Promise<IaPadrao | null> {
  try {
    const { rows } = await db.query<{ chave: string; valor: string | null }>(SQL_IA_PADRAO);
    return iaPadraoDasLinhas(rows);
  } catch {
    return null;
  }
}

/** Cliente mínimo do Supabase (service role) que a leitura usa. */
interface ClienteDeLeitura {
  from(tabela: "platform_config"): {
    select(colunas: string): {
      in(coluna: string, valores: string[]): PromiseLike<{
        data: Array<{ chave: string; valor: string | null }> | null;
        error: unknown;
      }>;
    };
  };
}

/** Leitura pelo cliente admin (telas e rotas). Nunca lança: erro = `null`. */
export async function lerIaPadrao(admin: unknown): Promise<IaPadrao | null> {
  try {
    const { data, error } = await (admin as ClienteDeLeitura)
      .from("platform_config")
      .select("chave, valor")
      .in("chave", [CHAVE_IA_PADRAO_PROVEDOR, CHAVE_IA_PADRAO_MODELO]);
    if (error) return null;
    return iaPadraoDasLinhas(data ?? []);
  } catch {
    return null;
  }
}

/**
 * Agente no padrão da organização sem IA padrão configurada: o turno é recusado
 * ANTES de sair byte para qualquer provedor (nunca cai num modelo de reserva).
 *
 * Estende `LlmBudgetExceededError` pelo mesmo motivo de `TokensEsgotadosError`:
 * quem já trata a recusa deliberada (escolta de handoff do turno, cancelamento
 * terminal na fila, agente do sistema que pula a rodada) trata esta igual.
 */
export class IaPadraoNaoConfiguradaError extends LlmBudgetExceededError {
  readonly code = "ia_padrao_nao_configurada" as const;
  constructor() {
    super(
      "a IA padrão da instalação não está configurada — agente no \"Padrão da organização\" não responde; quem administra a instalação configura em Cobrança › IA",
    );
  }
}

/** Título do aviso na Central — também a chave de dedup (um aberto por organização). */
export const TITULO_IA_PADRAO_AUSENTE = "A IA do plano não está configurada — os agentes no padrão da organização não respondem";

export const CORPO_IA_PADRAO_AUSENTE =
  "Os agentes marcados como \"Padrão da organização\" usam a IA fornecida pelo seu plano, e ela não está configurada nesta instalação. As conversas estão indo para a equipe. Fale com o suporte, ou troque a empresa de inteligência artificial do agente.";

/** Abre o aviso na Central (um aberto por org). Nunca lança. */
export async function avisarIaPadraoAusente(db: Pick<pg.Pool, "query">, orgId: string): Promise<void> {
  try {
    await db.query(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body)
       select $1, 'other', 'critical', $2, $3
       where not exists (
         select 1 from agent_inbox_items
         where organization_id = $1 and kind = 'other' and title = $2 and status = 'open'
       )`,
      [orgId, TITULO_IA_PADRAO_AUSENTE, CORPO_IA_PADRAO_AUSENTE],
    );
  } catch {
    // O aviso é informação; a recusa do turno segue sem ele.
  }
}

/**
 * Antes de gravar uma versão de agente marcada "Padrão da organização": o
 * retrato de provider/model vira o par EM VIGOR e a credencial da org sai.
 * `null` = a versão pede o padrão e ele não está configurado (quem chama recusa).
 * Versão fora do padrão volta intacta.
 */
export async function aplicarIaPadraoNaVersao<
  T extends { usa_ia_padrao?: boolean; provider?: string; model?: string; credential_id?: string | null },
>(admin: unknown, v: T): Promise<T | null> {
  if (v.usa_ia_padrao !== true) return v;
  const iaPadrao = await lerIaPadrao(admin);
  if (iaPadrao === null) return null;
  return { ...v, provider: iaPadrao.provider, model: iaPadrao.model, credential_id: null };
}

export const MENSAGEM_IA_PADRAO_AUSENTE = "A IA padrão não está configurada — fale com o suporte.";
