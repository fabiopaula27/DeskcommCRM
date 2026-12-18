/**
 * POST /api/v1/novidades/vistas — marca novidades como lidas pelo usuário da
 * sessão. Estado trivial por usuário (não é mutação de tenant): sem audit.
 * Ids que não existem são ignorados; marcar de novo é no-op.
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { TIPOS_DE_NOVIDADE } from "@/lib/novidades/schema";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpoSchema = z.union([
  z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }),
  z.object({ todas: z.literal(true), tipo: z.enum(TIPOS_DE_NOVIDADE).optional() }),
]);

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { data: sessao, error: erroDeSessao } = await (await createClient()).auth.getUser();
  if (erroDeSessao || !sessao.user) return fail("unauthenticated", "Faça login.", 401, { requestId });
  const userId = sessao.user.id;

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) return fail("validation_failed", "Corpo inválido", 400, { requestId });

  const admin = createAdminClient();
  let q = admin.from("platform_news" as never).select("id");
  if ("ids" in corpo.data) q = q.in("id", corpo.data.ids);
  else if (corpo.data.tipo) q = q.eq("tipo", corpo.data.tipo);
  const { data, error } = await q;
  if (error)
    return fail("internal_error", "Não foi possível marcar como lidas", 500, { requestId });

  const existentes = ((data ?? []) as unknown as Array<{ id: string }>).map((n) => n.id);
  if (existentes.length > 0) {
    const { error: erroGravacao } = await admin
      .from("platform_news_reads" as never)
      .upsert(existentes.map((id) => ({ news_id: id, user_id: userId })) as never, {
        onConflict: "news_id,user_id",
        ignoreDuplicates: true,
      });
    if (erroGravacao)
      return fail("internal_error", "Não foi possível marcar como lidas", 500, { requestId });
  }
  return ok({ marcadas: existentes.length }, { requestId });
}
