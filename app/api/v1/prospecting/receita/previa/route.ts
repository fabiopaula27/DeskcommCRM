/**
 * POST /api/v1/prospecting/receita/previa — `{ filtros }` → amostra de até 10 empresas.
 * NÃO grava nada (nem campanha, nem candidato, nem auditoria): é o operador conferindo
 * os filtros. A API da Receita não informa total; `tem_mais` diz se há outra página.
 * Só sessão com papel admin; a organização vem da sessão.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { criarClienteReceita } from "@/lib/prospecting/receita/cliente";
import { registrarCreditos } from "@/lib/prospecting/receita/config";
import { filtrosReceitaSchema } from "@/lib/prospecting/receita/filtros";
import { createAdminClient } from "@/lib/supabase/admin";
import { credencialOuFalha, falhaDaReceita, headers } from "../_comum";

export const dynamic = "force-dynamic";
const AMOSTRA = 10;
const corpoSchema = z.strictObject({ filtros: filtrosReceitaSchema });

export async function POST(req: NextRequest) {
  // Não escreve, mas é POST: suporte só-leitura também não consome a cota da API do cliente.
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "prospecting_receita" });
  if (!authz.ok) return authz.response;

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return fail("validation_failed", "Confira os filtros da busca.", 422, {
      requestId,
      headers,
      details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });

  const cred = await credencialOuFalha(authz.org.orgId, requestId);
  if (!cred.ok) return cred.falha;
  try {
    const { empresas, proximo, creditosRestantes } = await criarClienteReceita(cred.cfg).listarEmpresas(
      parsed.data.filtros,
      null,
      AMOSTRA,
    );
    void registrarCreditos(createAdminClient(), authz.org.orgId, creditosRestantes);
    return ok(
      { amostra: empresas.slice(0, AMOSTRA), total: null, tem_mais: proximo !== null },
      { requestId, headers },
    );
  } catch (e) {
    return falhaDaReceita(e, requestId);
  }
}
