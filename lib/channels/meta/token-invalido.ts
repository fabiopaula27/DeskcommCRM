/**
 * Laço de retorno do canal oficial: a Graph recusou o token (`error.code 190`)
 * e o operador precisa saber que tem de reconectar.
 *
 * Sem isto o envio falhava a cada mensagem com `meta_190`, e quem descobria era o
 * cliente esperando resposta. O aviso nasce na Central (`agent_inbox_items`),
 * UM por sessão enquanto estiver aberto — o mesmo molde do `canal_pausado`.
 *
 * NUNCA lança: é lateral ao envio, que já vai falhar com o erro original.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export const KIND_META_TOKEN_INVALID = "meta_token_invalid" as const;
/** Código da Graph para token inválido/expirado. */
export const GRAPH_CODIGO_TOKEN_INVALIDO = 190;

export const TITULO_META_TOKEN_INVALID = "A conexão com a Meta expirou";
export const CORPO_META_TOKEN_INVALID =
  "A conexão com a Meta expirou — reconecte em Conexões › API Oficial (Meta). Enquanto isso, as mensagens por este canal não saem.";

export type DesfechoDoAvisoDeToken = "aberto" | "ja_aberto" | "sem_sessao" | "falhou";

export async function avisarTokenInvalido(
  db: SupabaseClient,
  alvo: { organizationId: string; phoneNumberId: string },
): Promise<DesfechoDoAvisoDeToken> {
  try {
    // Só sessão da própria organização: a credencial do ambiente não tem linha
    // para apontar, e o aviso sem ref não levaria a lugar nenhum.
    const { data: sessao, error: erroSessao } = await db
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", alvo.organizationId)
      .eq("meta_phone_number_id", alvo.phoneNumberId)
      .is("archived_at", null)
      .maybeSingle();
    if (erroSessao) {
      logger.warn("[meta-token-invalido] leitura da sessão falhou", { detail: erroSessao.message });
      return "falhou";
    }
    if (!sessao) return "sem_sessao";
    const sessionId = (sessao as { id: string }).id;

    const { data: aberto, error: erroAberto } = await db
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", alvo.organizationId)
      .eq("kind", KIND_META_TOKEN_INVALID)
      .eq("status", "open")
      .eq("ref_id", sessionId)
      .limit(1)
      .maybeSingle();
    if (erroAberto) {
      logger.warn("[meta-token-invalido] leitura do aviso aberto falhou", { detail: erroAberto.message });
      return "falhou";
    }
    if (aberto) return "ja_aberto";

    const { error } = await db.from("agent_inbox_items").insert({
      organization_id: alvo.organizationId,
      kind: KIND_META_TOKEN_INVALID,
      severity: "critical",
      title: TITULO_META_TOKEN_INVALID,
      body: CORPO_META_TOKEN_INVALID,
      ref_kind: "channel_session",
      ref_id: sessionId,
    });
    // 23505: outra rodada abriu entre a leitura e o insert (índice único parcial da 9131).
    if (error?.code === "23505") return "ja_aberto";
    if (error) {
      logger.warn("[meta-token-invalido] abertura do aviso falhou", { detail: error.message });
      return "falhou";
    }
    return "aberto";
  } catch (err) {
    logger.warn("[meta-token-invalido] interrompido", {
      erro: err instanceof Error ? err.message : String(err),
    });
    return "falhou";
  }
}

/**
 * Fecha o laço: reconectar com sucesso resolve o aviso de token inválido aberto
 * para aquela sessão. Sem isto o aviso ficava na Central depois do conserto.
 * Escopado à organização; NUNCA lança (lateral à conexão, que já deu certo).
 */
export async function resolverAvisoDeTokenInvalido(
  db: SupabaseClient,
  alvo: { organizationId: string; channelSessionId: string },
): Promise<boolean> {
  try {
    const { error } = await db
      .from("agent_inbox_items")
      .update({ status: "resolved", resolved_at: new Date().toISOString() })
      .eq("organization_id", alvo.organizationId)
      .eq("kind", KIND_META_TOKEN_INVALID)
      .eq("ref_id", alvo.channelSessionId)
      .eq("status", "open");
    if (error) {
      logger.warn("[meta-token-invalido] resolução do aviso falhou", { detail: error.message });
      return false;
    }
    return true;
  } catch (err) {
    logger.warn("[meta-token-invalido] resolução interrompida", {
      erro: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
