/**
 * O miolo da conexão do canal oficial (Meta): valida a credencial na Graph, cifra o
 * token, grava (ou ressuscita) a linha e registra o webhook da sessão.
 *
 * Extraído de `POST /api/v1/channels/official` para ter DOIS chamadores — o formulário
 * manual e o Embedded Signup. Quem chama resolve organização, papel e corpo; aqui só
 * há o efeito. Nada aqui lança por erro esperado: o desfecho volta tipado.
 */
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";
import { resolverAvisoDeTokenInvalido } from "@/lib/channels/meta/token-invalido";
import { validateMetaCredentials } from "@/lib/channels/meta/validate-credentials";
import {
  registrarWebhookDaSessao,
  type DesfechoDoWebhookDaSessao,
} from "@/lib/channels/meta/webhook-da-sessao";
import { reactivateChannelSession } from "@/lib/channels/reactivate";
import { traduzirLimiteDoPlano } from "@/lib/cobranca/limites";
import { traduzir } from "@/lib/i18n/dicionario";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { metadataInicialDoCanal } from "@/lib/ai/elegibilidade/pre-go-live";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";

export type ConectarCanalOficialResultado =
  | {
      ok: true;
      channelSessionId: string;
      tokenCifrado: string;
      displayName: string;
      phoneNumber: string | null;
      webhook: DesfechoDoWebhookDaSessao | null;
    }
  | { ok: false; status: 409 | 422 | 500; code: string; message: string; details?: unknown };

const INDICE_DO_NUMERO_ATIVO = "channel_sessions_meta_phone_number_id_ativo_unique";

/** 23505 que cita o índice único da 0165 (mensagem ou details do PostgREST). */
function violouIndiceDoNumeroAtivo(erro: unknown): boolean {
  const e = erro as { code?: string; message?: string | null; details?: string | null } | null;
  if (e?.code !== "23505") return false;
  return `${e.message ?? ""} ${e.details ?? ""}`.includes(INDICE_DO_NUMERO_ATIVO);
}

export async function conectarCanalOficial(input: {
  orgId: string;
  userId: string;
  requestId: string;
  idioma: string | null;
  phoneNumberId: string;
  wabaId: string;
  token: string;
  base: string;
  extras?: Partial<{ meta_onboarding_modo: "novo" | "coexistencia" }>;
}): Promise<ConectarCanalOficialResultado> {
  const { orgId, userId, requestId, phoneNumberId, wabaId, token, base, extras } = input;
  const idioma = normalizarIdioma(input.idioma);
  const t = (texto: string) => traduzir(texto, idioma);

  // VALIDA ANTES DE GRAVAR — a rota não sabe com quem fala; ela pergunta se a
  // credencial presta e o canal responde.
  //
  // `wabaId` junto desde a fatia F1: a checagem do número sozinha aceita o par
  // trocado (número de uma conta, id de outra), e o registro do webhook logo abaixo
  // apontaria o override de um número que esta instalação não controla.
  const validacao = await validateMetaCredentials({
    phoneNumberId,
    token,
    wabaId,
  });
  if (!validacao.ok) {
    return { ok: false, status: 422, code: "invalid_request", message: validacao.motivo };
  }

  const admin = createAdminClient();
  const cifrado = await encryptWebhookSecret(admin, token);
  if (!cifrado) {
    // Sem a GUC de cifra configurada, gravar o token em claro seria pior que
    // recusar. O operador precisa saber que falta uma configuração de servidor.
    return {
      ok: false,
      status: 422,
      code: "invalid_request",
      message: t("cifra indisponível nesta instalação (GUC app.nuvemshop_oauth_key ausente) — o token não foi gravado"),
    };
  }

  // A busca NÃO filtra `archived_at`: um canal oficial excluído é exatamente o
  // que este POST precisa achar para trazer de volta. Ignorá-lo criaria uma
  // SEGUNDA linha oficial na org — e a linha velha continuaria segurando o par
  // (org, número) na trava da 0106.
  const buscarExistente = (colunas: string) =>
    admin
      .from("channel_sessions")
      .select(colunas)
      .eq("organization_id", orgId)
      .eq("provider", CHANNEL_PROVIDER_META)
      .maybeSingle();
  const { data: existenteRaw } = await queryTolerantToMissingArchived(
    () => buscarExistente(`id, ${ARCHIVED_AT}, webhook_path_token, display_name`),
    () => buscarExistente("id, webhook_path_token, display_name"),
  );
  const existente = existenteRaw as {
    id: string;
    archived_at?: string | null;
    webhook_path_token?: string | null;
    display_name?: string | null;
  } | null;

  const linha = {
    organization_id: orgId,
    provider: CHANNEL_PROVIDER_META,
    meta_phone_number_id: phoneNumberId,
    meta_waba_id: wabaId,
    meta_token_encrypted: cifrado,
    phone_number: validacao.displayPhoneNumber ? `+${validacao.displayPhoneNumber.replace(/\D/g, "")}` : null,
    // O nome do provedor só batiza a conexão; depois dela o nome é do operador
    // (Renomear), e salvar a credencial de novo não o apaga. Mesma regra do
    // `coalesce(display_name, ...)` do pareamento por QR.
    display_name: existente?.display_name || (validacao.verifiedName ?? "Canal oficial"),
    status: "WORKING",
    ...(extras ?? {}),
  };

  // `update` quando já existe em vez de upsert: a trava única de (org,
  // phone_number) não serve de árbitro de `ON CONFLICT` aqui. Era DEFERRABLE
  // (medido ao criar a sessão de teste da Fase 3b, e o Postgres recusa
  // constraint deferível na inferência); a migration 0107 a trocou por um índice
  // único PARCIAL (`where archived_at is null`), que só seria inferível se a
  // cláusula repetisse o predicado — e o cliente do PostgREST não expõe isso.
  // Mudou a razão, não a escolha.
  //
  // O update passa por `reactivateChannelSession` porque reconectar é
  // ressuscitar: o mesmo patch que devolve status, credencial e número tem que
  // devolver a linha à vida, ou o canal fica "conectado" na tela e excluído para
  // todo o resto do sistema. Para o canal que já estava ativo é um no-op — e a
  // auditoria de volta sai de lá, junto da ressurreição, não daqui.
  let idDaSessao: string | null = existente?.id ?? null;
  let webhookPathToken: string | null = existente?.webhook_path_token ?? null;
  let error: { message?: string | null } | null = null;

  if (existente) {
    ({ error } = await reactivateChannelSession(
      admin,
      {
        organizationId: orgId,
        channelSessionId: existente.id,
        archivedAt: existente.archived_at ?? null,
      },
      linha,
      {
        userId,
        requestId,
        metadata: { provider: CHANNEL_PROVIDER_META, phone_number: linha.phone_number },
      },
    ));
  } else {
    // `select("id, webhook_path_token")` porque o registro do webhook logo abaixo
    // precisa dos DOIS: o id para gravar o desfecho na mesma linha, e o token porque
    // é ele que compõe a URL que a Meta vai chamar. O INSERT não os devolve sozinho,
    // e reler a linha por (org, provider) seria uma segunda ida ao banco pelo dado
    // que este INSERT acabou de criar.
    const inserida = await admin
      .from("channel_sessions")
      .insert({
        ...linha,
        webhook_secret_encrypted: cifrado,
        metadata: metadataInicialDoCanal(),
      })
      .select("id, webhook_path_token")
      .maybeSingle();
    error = inserida.error;
    idDaSessao = inserida.data?.id ?? null;
    webhookPathToken = inserida.data?.webhook_path_token ?? null;
  }

  if (error) {
    // Índice único da 0165: o mesmo `meta_phone_number_id` já está ATIVO em outra
    // organização. Recusa clara, sem tocar na outra org.
    // SÓ esse índice: outras unicidades da mesma escrita (ex.: (org, phone_number),
    // 0106/0107) não são "número em outra empresa" e seguem para o 500.
    if (violouIndiceDoNumeroAtivo(error)) {
      return {
        ok: false,
        status: 409,
        code: "phone_number_in_use",
        message: t("Este número já está conectado em outra empresa desta instalação"),
      };
    }
    // Ressuscitar ou criar o canal acima do plano: o gatilho de canais recusa (spec cobrança §5).
    const limite = traduzirLimiteDoPlano(error, idioma);
    if (limite) {
      return { ok: false, status: 409, code: limite.code, message: limite.message, details: limite.details };
    }
    return { ok: false, status: 500, code: "internal_error", message: error.message ?? "channel_session_write_failed" };
  }

  if (!idDaSessao) {
    return { ok: false, status: 500, code: "internal_error", message: "channel_session_write_failed" };
  }

  // Laço fechado: a credencial nova acabou de ser validada na Graph e gravada, então
  // o aviso "a conexão com a Meta expirou" desta sessão perdeu o motivo. Nunca lança.
  await resolverAvisoDeTokenInvalido(admin, { organizationId: orgId, channelSessionId: idDaSessao });

  // ─── O webhook DESTE número, registrado pela própria instalação (fatia F1) ──
  // DEPOIS de gravar, nunca antes: o GET de verificação da Meta chega no instante
  // em que o override é registrado e procura a sessão pelo `webhook_path_token` —
  // registrar antes de a linha existir devolveria 404 e a Meta marcaria o webhook
  // como inválido, que é pior que não registrar.
  //
  // E o desfecho volta na RESPOSTA, não só no log: quem colou as credenciais precisa
  // saber que o canal envia mas ainda não entrega, com o motivo em mãos.
  const webhook =
    webhookPathToken
      ? await registrarWebhookDaSessao({
          admin,
          channelSessionId: idDaSessao,
          phoneNumberId,
          wabaId,
          tokenCifrado: cifrado,
          webhookPathToken,
          base,
          requestId,
        })
      : null;

  return {
    ok: true,
    channelSessionId: idDaSessao,
    tokenCifrado: cifrado,
    displayName: linha.display_name,
    phoneNumber: linha.phone_number,
    webhook,
  };
}
