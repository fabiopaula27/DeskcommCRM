/**
 * GET /api/v1/cobranca/servicos — o menu Serviços da empresa (migration 9141):
 * o catálogo visível para ela e as contratações dela. Admin da org (a mesma
 * régua de Plano e cobrança); a org vem da sessão.
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { provedorDaInstalacao } from "@/lib/cobranca/configuracao";
import { exigeDocumento } from "@/lib/cobranca/documento";
import { listarServicosVisiveis } from "@/lib/cobranca/servicos/catalogo";
import { COLUNAS_DA_CONTRATACAO, type Contratacao } from "@/lib/cobranca/servicos/vocabulario";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "cobranca_servicos", permiteOrgSuspensa: true });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const orgId = authz.org.orgId;
  try {
    const [servicos, contratacoes, provedor, assinatura] = await Promise.all([
      listarServicosVisiveis(admin, orgId),
      admin
        .from("cobranca_servicos_contratacoes")
        .select(COLUNAS_DA_CONTRATACAO)
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false })
        .limit(200),
      provedorDaInstalacao(),
      admin.from("cobranca_assinaturas").select("provedor, provedor_cliente_id").eq("organization_id", orgId).maybeSingle(),
    ]);
    if (contratacoes.error || assinatura.error) throw new Error("leitura");
    const lida = assinatura.data as { provedor: string | null; provedor_cliente_id: string | null } | null;
    const clienteExiste = provedor !== null && lida?.provedor === provedor && lida.provedor_cliente_id !== null;
    return ok(
      {
        servicos,
        contratacoes: (contratacoes.data ?? []) as Contratacao[],
        provedor_configurado: provedor !== null,
        parcelas_disponiveis: provedor === "asaas",
        exige_documento: exigeDocumento(provedor, clienteExiste),
      },
      { requestId },
    );
  } catch {
    return fail("internal_error", "Não foi possível ler os serviços.", 500, { requestId });
  }
}
