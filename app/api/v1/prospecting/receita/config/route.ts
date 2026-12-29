/**
 * Integração "Sistema Receita" (prospecção por CNPJ) de UMA organização.
 *
 * GET    — estado sem segredo (a chave nunca sai; só os 4 últimos).
 * PUT    — { base_url, api_key? } testa a conexão ANTES de gravar; sem api_key mantém a atual.
 * DELETE — remove a integração.
 *
 * Só sessão (cookie) com papel admin: a organização vem da sessão, nunca do body.
 * Erros do teste: 422 `receita_auth` (chave recusada), `receita_indisponivel`
 * (rede/limite/5xx/sem permissão) e `receita_invalida` (URL ou resposta inválida).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { bufToBytea, encryptKey } from "@/lib/crypto/aes_gcm";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { criarClienteReceita, ReceitaApiError } from "@/lib/prospecting/receita/cliente";
import { lerEstadoConfigReceita, MENSAGEM_CHAVE_ILEGIVEL, mensagemDoErroDaReceita } from "@/lib/prospecting/receita/config";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

const corpoSchema = z.strictObject({
  base_url: z.string().trim().min(1).max(300),
  api_key: z.string().trim().min(8).max(500).optional(),
});

function origemDe(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function falhaDoTeste(e: unknown, requestId: string) {
  const kind = e instanceof ReceitaApiError ? e.kind : "invalid";
  const codigo =
    kind === "auth" ? "receita_auth" : kind === "invalid" ? "receita_invalida" : "receita_indisponivel";
  return fail(codigo, mensagemDoErroDaReceita(e), 422, { requestId, headers });
}

export async function GET() {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("prospecting_receita_settings")
    .select("base_url, api_key_last4, last_check_at, last_check_error, creditos_restantes, creditos_lidos_em")
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "Não foi possível ler a configuração.", 500, { requestId, headers });
  return ok(
    {
      configurado: !!data,
      base_url: data?.base_url ?? null,
      api_key_last4: data?.api_key_last4 ?? null,
      last_check_at: data?.last_check_at ?? null,
      last_check_error: data?.last_check_error ?? null,
      creditos_restantes: data?.creditos_restantes ?? null,
      creditos_lidos_em: data?.creditos_lidos_em ?? null,
    },
    { requestId, headers },
  );
}

export async function PUT(req: NextRequest) {
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;
  const org = authz.org.orgId;

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return fail("validation_failed", "Informe o endereço da API e, na primeira vez, a chave.", 422, {
      requestId,
      headers,
    });
  const admin = createAdminClient();
  let apiKey = parsed.data.api_key;
  if (!apiKey) {
    const atual = await lerEstadoConfigReceita(admin, org);
    if (atual.estado === "ilegivel")
      return fail("receita_chave_ilegivel", MENSAGEM_CHAVE_ILEGIVEL, 409, { requestId, headers });
    if (atual.estado === "ausente")
      return fail("validation_failed", "Informe a chave de API do Sistema Receita.", 422, { requestId, headers });
    // A chave guardada só viaja para o endereço a que foi dada: outro destino pede a chave de novo.
    if (origemDe(parsed.data.base_url) !== origemDe(atual.baseUrl))
      return fail("receita_chave_obrigatoria", "Informe a chave de novo ao trocar o endereço.", 422, {
        requestId,
        headers,
      });
    apiKey = atual.apiKey;
  }

  // A cifra precisa estar disponível ANTES de tocar o serviço remoto.
  let cifra: ReturnType<typeof encryptKey>;
  try {
    cifra = encryptKey(apiKey);
  } catch {
    return fail(
      "unavailable",
      "Configure a chave de cifra do servidor (AI_CRED_AES_KEY) antes de guardar a chave.",
      503,
      { requestId, headers },
    );
  }

  let baseUrl = parsed.data.base_url;
  let creditos: number | undefined;
  try {
    ({ creditosRestantes: creditos } = await criarClienteReceita({ baseUrl, apiKey }).testar());
  } catch (e) {
    return falhaDoTeste(e, requestId);
  }
  baseUrl = baseUrl.replace(/\/+$/, "");

  const { error } = await admin.from("prospecting_receita_settings").upsert(
    {
      organization_id: org,
      base_url: baseUrl,
      api_key_ciphertext: bufToBytea(cifra.ciphertext),
      api_key_iv: bufToBytea(cifra.iv),
      api_key_tag: bufToBytea(cifra.tag),
      api_key_last4: cifra.last4,
      last_check_at: new Date().toISOString(),
      last_check_error: null,
      // Sem saldo na resposta, apaga o anterior: podia ser o de outra chave.
      creditos_restantes: creditos ?? null,
      creditos_lidos_em: creditos === undefined ? null : new Date().toISOString(),
      updated_by: authz.user.id,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id" },
  );
  if (error) {
    logger.error("prospecting.receita_config_nao_gravada", { requestId, codigo: error.code });
    return fail("internal_error", "Não foi possível guardar a configuração.", 500, { requestId, headers });
  }
  void audit({
    action: "prospecting.receita_config_updated",
    organizationId: org,
    actorUserId: authz.user.id,
    resourceType: "prospecting_receita",
    metadata: { api_key_last4: cifra.last4, chave_trocada: !!parsed.data.api_key },
    requestId,
  });
  return ok(
    { configurado: true, base_url: baseUrl, api_key_last4: cifra.last4, last_check_error: null },
    { requestId, headers },
  );
}

export async function DELETE() {
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;
  const org = authz.org.orgId;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("prospecting_receita_settings")
    .delete()
    .eq("organization_id", org)
    .select("organization_id");
  if (error) return fail("internal_error", "Não foi possível remover a configuração.", 500, { requestId, headers });
  // Só há mutação (e auditoria) se havia linha para remover.
  if (data && data.length > 0)
    void audit({
      action: "prospecting.receita_config_removed",
      organizationId: org,
      actorUserId: authz.user.id,
      resourceType: "prospecting_receita",
      metadata: {},
      requestId,
    });
  return ok({ configurado: false }, { requestId, headers });
}
