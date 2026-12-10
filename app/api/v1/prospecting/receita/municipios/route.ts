/**
 * GET /api/v1/prospecting/receita/municipios?uf=SP,RJ — municípios das UFs, com o código
 * da PRÓPRIA Receita (São Paulo = 7107), não o do IBGE. Só leitura: sem auditoria.
 * Só sessão com papel admin; a organização vem da sessão.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { criarClienteReceita } from "@/lib/prospecting/receita/cliente";
import { credencialOuFalha, falhaDaReceita, headers } from "../_comum";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;

  const ufs = (req.nextUrl.searchParams.get("uf") ?? "")
    .split(",")
    .map((u) => u.trim().toUpperCase())
    .filter(Boolean);
  if (ufs.length === 0 || ufs.length > 27 || ufs.some((u) => !/^[A-Z]{2}$/.test(u)))
    return fail("validation_failed", "Escolha ao menos um estado (UF) válido.", 422, { requestId, headers });

  const cred = await credencialOuFalha(authz.org.orgId, requestId);
  if (!cred.ok) return cred.falha;
  try {
    return ok(await criarClienteReceita(cred.cfg).listarMunicipios(ufs), { requestId, headers });
  } catch (e) {
    return falhaDaReceita(e, requestId);
  }
}
