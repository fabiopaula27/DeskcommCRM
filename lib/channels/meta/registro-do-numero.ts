/**
 * O `/register` do número na Cloud API, com o PIN de duas etapas GUARDADO cifrado.
 *
 * Usado pela conexão do Embedded Signup (modo `novo`) e pela rota de tentar de novo.
 * Idempotente: se a sessão já tem PIN, reusa — gerar outro a cada tentativa trocaria
 * a verificação em duas etapas do número a cada clique. PIN e token nunca saem daqui.
 */
import {
  gerarPin,
  registrarNumeroNaCloudApi,
} from "@/lib/channels/meta/cadastro-incorporado-graph";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";

type Admin = ReturnType<typeof createAdminClient>;

export interface DesfechoDoRegistro {
  registrado: boolean;
  erro: string | null;
  /** Presente quando o desfecho NÃO pôde ser gravado no banco. */
  naoSalvo?: true;
}

export const PREFIXO_DO_ERRO_DE_REGISTRO = "A Meta recusou o registro do número: ";
const ERRO_AO_GUARDAR_PIN =
  "Não foi possível guardar o PIN com segurança neste servidor. Tente de novo em instantes.";

export async function registrarNumeroComPinGuardado(input: {
  admin: Admin;
  orgId: string;
  channelSessionId: string;
  phoneNumberId: string;
  token: string;
  pinCifrado: string | null;
}): Promise<DesfechoDoRegistro> {
  const { admin, orgId, channelSessionId } = input;
  let pin: string | null = input.pinCifrado
    ? await decryptWebhookSecret(admin, input.pinCifrado)
    : null;
  if (!pin) {
    pin = gerarPin();
    const cifrado = await encryptWebhookSecret(admin, pin);
    // Sem cifra, ou sem gravar o PIN, NÃO chama a Meta: registrar com um PIN que
    // ficou guardado em lugar nenhum deixa o número com verificação em duas
    // etapas que ninguém conhece.
    const pinGuardado =
      cifrado !== null &&
      (await gravar(admin, orgId, channelSessionId, { meta_register_pin_encrypted: cifrado }));
    if (!pinGuardado) {
      await gravar(admin, orgId, channelSessionId, { meta_register_erro: ERRO_AO_GUARDAR_PIN });
      return { registrado: false, erro: ERRO_AO_GUARDAR_PIN };
    }
  }

  const res = await registrarNumeroNaCloudApi({
    phoneNumberId: input.phoneNumberId,
    token: input.token,
    pin,
  });
  const erro = res.ok ? null : `${PREFIXO_DO_ERRO_DE_REGISTRO}${res.motivo}`;
  // `meta_register_em` = quando o /register CONCLUIU com sucesso (migration 9130).
  const salvo = await gravar(admin, orgId, channelSessionId, {
    meta_register_erro: erro,
    ...(res.ok ? { meta_register_em: new Date().toISOString() } : {}),
  });
  // O desfecho volta mesmo sem ter sido salvo — é o que aconteceu na Meta —, mas
  // marcado: a tela não pode afirmar como gravado um estado que o banco não tem.
  return salvo ? { registrado: res.ok, erro } : { registrado: res.ok, erro, naoSalvo: true };
}

/** Grava e diz se gravou. Falha vai para o log (só ids e mensagem do banco, nunca segredo). */
async function gravar(
  admin: Admin,
  orgId: string,
  id: string,
  campos: Record<string, string | null>,
): Promise<boolean> {
  const { error } = await admin
    .from("channel_sessions")
    .update(campos)
    .eq("organization_id", orgId)
    .eq("id", id);
  if (error) {
    logger.error("[meta.registro] falha ao gravar desfecho do registro", {
      organization_id: orgId,
      channel_session_id: id,
      campos: Object.keys(campos),
      error: error.message,
    });
    return false;
  }
  return true;
}

/** A sessão oficial (Meta) ATIVA da organização, com o que o `/register` e o PIN pedem. */
export interface SessaoOficialParaRegistro {
  id: string;
  meta_phone_number_id: string | null;
  meta_token_encrypted: string | null;
  meta_register_pin_encrypted: string | null;
}

/**
 * Distingue "a leitura falhou" (`ok: false`) de "não há sessão" (`sessao: null`):
 * quem decide gerar PIN NÃO pode tratar falha de leitura como ausência de PIN.
 */
export async function lerSessaoOficialParaRegistroComStatus(
  admin: Admin,
  orgId: string,
): Promise<{ ok: true; sessao: SessaoOficialParaRegistro | null } | { ok: false }> {
  const consultar = () =>
    admin
      .from("channel_sessions")
      .select("id, meta_phone_number_id, meta_token_encrypted, meta_register_pin_encrypted")
      .eq("organization_id", orgId)
      .eq("provider", CHANNEL_PROVIDER_META);
  const { data, error } = await queryTolerantToMissingArchived(
    () => consultar().is(ARCHIVED_AT, null).maybeSingle(),
    () => consultar().maybeSingle(),
  );
  if (error) {
    logger.error("[meta.registro] falha ao ler a sessão oficial", {
      organization_id: orgId,
      error: error.message,
    });
    return { ok: false };
  }
  return { ok: true, sessao: (data as SessaoOficialParaRegistro | null) ?? null };
}

export async function lerSessaoOficialParaRegistro(
  admin: Admin,
  orgId: string,
): Promise<SessaoOficialParaRegistro | null> {
  const lido = await lerSessaoOficialParaRegistroComStatus(admin, orgId);
  return lido.ok ? lido.sessao : null;
}
