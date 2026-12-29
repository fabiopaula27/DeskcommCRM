/**
 * GET /api/v1/admin/cobranca/servicos/contratacoes — as contratações de todas as
 * empresas, para o painel do revendedor (migration 9141). Só leitura.
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { falhaDaEscritaDePlatformAdmin, requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { listarContratacoesDoPainel } from "@/lib/cobranca/servicos/catalogo";
import { SITUACOES_DA_CONTRATACAO } from "@/lib/cobranca/servicos/vocabulario";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(req: NextRequest) {
  const requestId = randomUUID();
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const bruta = req.nextUrl.searchParams.get("situacao") ?? undefined;
  const situacao = SITUACOES_DA_CONTRATACAO.find((s) => s === bruta);
  const cursor = req.nextUrl.searchParams.get("cursor") ?? undefined;
  try {
    const r = await listarContratacoesDoPainel(admin, { situacao, cursor });
    return ok(r.itens, { requestId, meta: { cursor: r.cursor, has_more: r.cursor !== null } });
  } catch {
    return fail("internal_error", "Não foi possível ler as contratações", 500, { requestId });
  }
}
