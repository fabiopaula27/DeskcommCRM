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
import { ARCHIVED_AT } from "@/lib/channels/archived";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";
import type { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";

type Admin = ReturnType<typeof createAdminClient>;

export interface DesfechoDoRegistro {
  registrado: boolean;
  erro: string | null;
}

export const PREFIXO_DO_ERRO_DE_REGISTRO = "A Meta recusou o registro do número: ";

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
    if (!cifrado) {
      // Sem cifra não há onde guardar o PIN; registrar com um PIN perdido deixaria
      // o número com verificação em duas etapas que ninguém conhece.
      const erro = "Não foi possível guardar o PIN com segurança neste servidor.";
      await gravar(admin, orgId, channelSessionId, { meta_register_erro: erro });
      return { registrado: false, erro };
    }
    await gravar(admin, orgId, channelSessionId, { meta_register_pin_encrypted: cifrado });
  }

  const res = await registrarNumeroNaCloudApi({
    phoneNumberId: input.phoneNumberId,
    token: input.token,
    pin,
  });
  const erro = res.ok ? null : `${PREFIXO_DO_ERRO_DE_REGISTRO}${res.motivo}`;
  await gravar(admin, orgId, channelSessionId, { meta_register_erro: erro });
  return { registrado: res.ok, erro };
}

async function gravar(
  admin: Admin,
  orgId: string,
  id: string,
  campos: Record<string, string | null>,
): Promise<void> {
  await admin
    .from("channel_sessions")
    .update({ ...campos, meta_register_em: new Date().toISOString() })
    .eq("organization_id", orgId)
    .eq("id", id);
}

/** A sessão oficial (Meta) ATIVA da organização, com o que o `/register` e o PIN pedem. */
export interface SessaoOficialParaRegistro {
  id: string;
  meta_phone_number_id: string | null;
  meta_token_encrypted: string | null;
  meta_register_pin_encrypted: string | null;
}

export async function lerSessaoOficialParaRegistro(
  admin: Admin,
  orgId: string,
): Promise<SessaoOficialParaRegistro | null> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id, meta_phone_number_id, meta_token_encrypted, meta_register_pin_encrypted")
    .eq("organization_id", orgId)
    .eq("provider", CHANNEL_PROVIDER_META)
    .is(ARCHIVED_AT, null)
    .maybeSingle();
  if (error || !data) return null;
  return data as SessaoOficialParaRegistro;
}
