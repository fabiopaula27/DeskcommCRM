/**
 * GET /api/v1/reports/rastreador — aba Rastreador de conversões.
 * Lê com service role SEMPRE filtrando `organization_id` da org ativa (vinda de
 * `lerContexto`, nunca do pedido): a leitura mora em
 * `lib/relatorios/rastreador-carga.ts` (a mesma do PDF) e a soma em `rastreador.ts`.
 */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { carregarDadosDoRastreador } from "@/lib/relatorios/rastreador-carga";
import { createAdminClient } from "@/lib/supabase/admin";

import { lerContexto } from "../_comum";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const ctx = await lerContexto(req, requestId);
  if (!ctx.ok) return ctx.response;

  const admin = createAdminClient() as unknown as SupabaseClient;
  const dados = await carregarDadosDoRastreador(admin, { orgId: ctx.orgId, from: ctx.from, to: ctx.to, tz: ctx.tz });
  if (!dados) return fail("internal_error", "Não consegui montar o relatório agora.", 500, { requestId });

  return ok(dados, { requestId });
}
