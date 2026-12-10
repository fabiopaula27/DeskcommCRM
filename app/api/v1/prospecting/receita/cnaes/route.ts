/**
 * GET /api/v1/prospecting/receita/cnaes?q=texto — CNAEs pela descrição (até 50).
 * Só leitura: sem auditoria. Só sessão com papel admin; a organização vem da sessão.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { criarClienteReceita } from "@/lib/prospecting/receita/cliente";
import { credencialOuFalha, falhaDaReceita, headers } from "../_comum";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;

  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  const cred = await credencialOuFalha(authz.org.orgId, requestId);
  if (!cred.ok) return cred.falha;
  try {
    return ok(await criarClienteReceita(cred.cfg).buscarCnaes(q), { requestId, headers });
  } catch (e) {
    return falhaDaReceita(e, requestId);
  }
}
