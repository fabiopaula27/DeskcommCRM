/**
 * Passa os serviços de uma conexão ARQUIVADA para a nova (número principal).
 *
 * Quem faz o trabalho é a função do banco `fn_transferir_servicos_do_canal`
 * (uma transação, recusa canal de outra org / origem ativa / destino arquivado).
 * Aqui só chamamos, auditamos e nunca lançamos: o chamador é uma rota de status
 * ou o webhook de conexão, e nenhum dos dois pode mudar de resposta por isso.
 *
 * Nada de telefone em audit nem em log — só ids e contagens.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";

export type ResultadoDaTransferencia =
  | { ok: true; contagens: Record<string, number> }
  | { ok: false; motivo: string };

export async function transferirServicos(
  admin: SupabaseClient,
  input: { orgId: string; de: string; para: string; actorUserId: string | null; requestId?: string },
): Promise<ResultadoDaTransferencia> {
  try {
    const { data, error } = await admin.rpc("fn_transferir_servicos_do_canal" as never, {
      p_org: input.orgId,
      p_de: input.de,
      p_para: input.para,
    } as never);
    if (error) {
      const motivo = (error as { message?: string }).message ?? "erro_desconhecido";
      logger.warn("[numero-principal] transferência recusada", { orgId: input.orgId, de: input.de, para: input.para, motivo });
      return { ok: false, motivo };
    }
    const contagens = (data && typeof data === "object" ? data : {}) as Record<string, number>;
    // A transferência já aconteceu: audit que falha não a desfaz nem a desmente.
    try {
      await audit({
        action: "channel.services_transferred",
        actorUserId: input.actorUserId,
        organizationId: input.orgId,
        resourceType: "channel_session",
        resourceId: input.para,
        requestId: input.requestId ?? null,
        metadata: { de: input.de, para: input.para, contagens },
      });
    } catch (err) {
      logger.error("[numero-principal] audit da transferência falhou", {
        orgId: input.orgId,
        para: input.para,
        motivo: err instanceof Error ? err.message : "erro_desconhecido",
      });
    }
    return { ok: true, contagens };
  } catch (err) {
    const motivo = err instanceof Error ? err.message : "erro_desconhecido";
    logger.error("[numero-principal] transferência falhou", { orgId: input.orgId, de: input.de, para: input.para, motivo });
    return { ok: false, motivo };
  }
}

const soDigitos = (v: string | null | undefined): string => (v ?? "").replace(/\D/g, "");

/**
 * Acha as conexões ARQUIVADAS da organização com o mesmo telefone (por dígitos)
 * e passa os serviços de cada uma, da mais antiga para a mais nova, para `novoId`.
 * Devolve quantas transferiu. Nunca lança.
 */
export async function consolidarPorTelefone(
  admin: SupabaseClient,
  input: { orgId: string; novoId: string; telefone: string; actorUserId: string | null },
): Promise<number> {
  const digitos = soDigitos(input.telefone);
  if (!digitos) return 0;
  try {
    const { data, error } = await admin
      .from("channel_sessions")
      .select("id, phone_number, archived_at")
      .eq("organization_id", input.orgId)
      .not("archived_at", "is", null)
      .neq("id", input.novoId)
      .order("archived_at", { ascending: true });
    if (error) throw new Error(error.message);
    const antigas = ((data ?? []) as { id: string; phone_number: string | null }[]).filter(
      (l) => soDigitos(l.phone_number) === digitos,
    );
    let feitas = 0;
    for (const antiga of antigas) {
      const r = await transferirServicos(admin, {
        orgId: input.orgId,
        de: antiga.id,
        para: input.novoId,
        actorUserId: input.actorUserId,
      });
      if (r.ok) feitas += 1;
    }
    return feitas;
  } catch (err) {
    logger.error("[numero-principal] consolidação por telefone falhou", {
      orgId: input.orgId,
      novoId: input.novoId,
      motivo: err instanceof Error ? err.message : "erro_desconhecido",
    });
    return 0;
  }
}
