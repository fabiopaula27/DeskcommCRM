/**
 * POST /api/v1/prospecting/receita/config/testar — testa a conexão já gravada
 * e registra o resultado (`last_check_at`/`last_check_error`, mensagem curta
 * sem URL nem chave). Resposta: { data: { ok, erro? } }. Falha do Sistema
 * Receita NÃO é erro HTTP: vem em `ok:false`. Sem configuração: 404.
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { criarClienteReceita } from "@/lib/prospecting/receita/cliente";
import { lerEstadoConfigReceita, MENSAGEM_CHAVE_ILEGIVEL, mensagemDoErroDaReceita, registrarCreditos } from "@/lib/prospecting/receita/config";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function POST() {
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;
  const org = authz.org.orgId;
  const admin = createAdminClient();
  const cfg = await lerEstadoConfigReceita(admin, org);
  if (cfg.estado === "ilegivel")
    return fail("receita_chave_ilegivel", MENSAGEM_CHAVE_ILEGIVEL, 409, { requestId, headers });
  if (cfg.estado === "ausente")
    return fail("not_found", "A integração com o Sistema Receita ainda não foi configurada.", 404, {
      requestId,
      headers,
    });

  let erro: string | null = null;
  let creditos: number | undefined;
  try {
    ({ creditosRestantes: creditos } = await criarClienteReceita({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
    }).testar());
  } catch (e) {
    erro = mensagemDoErroDaReceita(e);
  }
  const { error } = await admin
    .from("prospecting_receita_settings")
    .update({ last_check_at: new Date().toISOString(), last_check_error: erro })
    .eq("organization_id", org);
  if (error) return fail("internal_error", "Não foi possível registrar o teste.", 500, { requestId, headers });
  await registrarCreditos(admin, org, creditos);
  void audit({
    action: "prospecting.receita_config_tested",
    organizationId: org,
    actorUserId: authz.user.id,
    resourceType: "prospecting_receita",
    metadata: { ok: erro === null },
    requestId,
  });
  return ok(erro === null ? { ok: true } : { ok: false, erro }, { requestId, headers });
}
