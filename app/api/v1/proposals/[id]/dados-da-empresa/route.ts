// app/api/v1/proposals/[id]/dados-da-empresa/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { lerContratadoDaOrganizacao } from "@/lib/propostas/contratado-da-organizacao";
import { sePropostasDesligadas } from "@/lib/propostas/porta";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/**
 * "PUXAR DADOS DA EMPRESA" — devolve o contratado montado com os dados da
 * Organização (Configurações › Organização). É LEITURA: não grava nada (quem mescla e salva é o
 * formulário), por isso não audita nem pede `requireSupportWrite`.
 */
export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const desligada = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (desligada) return desligada;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;
  const orgId = authz.org.orgId;
  const supabase = await createClient();

  // `organization_id` vem da sessão: proposta de outra organização é 404.
  const { data } = await supabase
    .from("crm_proposals")
    .select("id")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (!data) return fail("not_found", t("Proposta não encontrada."), 404, { requestId });

  const contratado = await lerContratadoDaOrganizacao(supabase, orgId);
  if (!contratado) return fail("not_found", t("Organização não encontrada."), 404, { requestId });

  return ok({ contratado }, { requestId });
}
