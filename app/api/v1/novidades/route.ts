/**
 * GET /api/v1/novidades — página da janela "Novidades" do usuário (10 por vez),
 * com `lida` por usuário e a contagem de não lidas por tipo.
 *
 * Tabela de plataforma (sem organization_id): só o admin client a alcança; o
 * usuário vem SEMPRE da sessão (`getUser`), nunca do corpo ou da query.
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { COLUNAS_DA_NOVIDADE, TIPOS_DE_NOVIDADE, type Novidade } from "@/lib/novidades/schema";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const POR_PAGINA = 10;

const consultaSchema = z.object({
  tipo: z.enum(TIPOS_DE_NOVIDADE).optional(),
  filtro: z.enum(["todas", "nao_lidas"]).default("todas"),
  cursor: z.string().max(300).optional(),
});

const cursorSchema = z.object({
  created_at: z.string().regex(/^[0-9T:.+\-Z ]{10,40}$/),
  id: z.string().uuid(),
});

function lerCursor(bruto: string): z.infer<typeof cursorSchema> | null {
  try {
    const r = cursorSchema.safeParse(JSON.parse(Buffer.from(bruto, "base64url").toString("utf8")));
    return r.success && !Number.isNaN(Date.parse(r.data.created_at)) ? r.data : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const { data: sessao, error: erroDeSessao } = await (await createClient()).auth.getUser();
  if (erroDeSessao || !sessao.user) return fail("unauthenticated", "Faça login.", 401, { requestId });
  const userId = sessao.user.id;

  const consulta = consultaSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!consulta.success)
    return fail("validation_failed", "Parâmetros inválidos", 400, { requestId });
  const { tipo, filtro, cursor } = consulta.data;
  const cursorLido = cursor ? lerCursor(cursor) : null;
  if (cursor && !cursorLido)
    return fail("validation_failed", "Cursor inválido", 400, { requestId });

  const admin = createAdminClient();
  const falha = () =>
    fail("internal_error", "Não foi possível listar as novidades", 500, { requestId });

  const { data: leituras, error: erroLeituras } = await admin
    .from("platform_news_reads" as never)
    .select("news_id")
    .eq("user_id", userId);
  if (erroLeituras) return falha();
  const lidas = new Set(
    ((leituras ?? []) as unknown as Array<{ news_id: string }>).map((l) => l.news_id),
  );

  // Todas as novidades (id, tipo, data) — base da contagem de não lidas e,
  // no filtro "Não lidas", da escolha da página em memória: pôr os ids LIDOS
  // num `not.in.(...)` fazia a URL crescer a cada leitura até estourar.
  const { data: todas, error: erroContagem } = await admin
    .from("platform_news" as never)
    .select("id, tipo, created_at");
  if (erroContagem) return falha();
  type Resumida = { id: string; tipo: keyof typeof naoLidas; created_at: string };
  const resumidas = (todas ?? []) as unknown as Resumida[];
  const naoLidas = { funcao: 0, correcao: 0 };
  for (const n of resumidas) {
    if (!lidas.has(n.id) && n.tipo in naoLidas) naoLidas[n.tipo] += 1;
  }

  let linhas: Novidade[];
  if (filtro === "nao_lidas") {
    const depoisDoCursor = (n: Resumida) => {
      if (!cursorLido) return true;
      const a = Date.parse(n.created_at);
      const c = Date.parse(cursorLido.created_at);
      return a < c || (a === c && n.id < cursorLido.id);
    };
    const candidatos = resumidas
      .filter((n) => !lidas.has(n.id) && (!tipo || n.tipo === tipo) && depoisDoCursor(n))
      .sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at) || (y.id < x.id ? -1 : 1))
      .slice(0, POR_PAGINA + 1)
      .map((n) => n.id);
    if (candidatos.length === 0) {
      linhas = [];
    } else {
      const { data, error } = await admin
        .from("platform_news" as never)
        .select(COLUNAS_DA_NOVIDADE)
        .in("id", candidatos)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
      if (error) return falha();
      linhas = (data ?? []) as unknown as Novidade[];
    }
  } else {
    let q = admin.from("platform_news" as never).select(COLUNAS_DA_NOVIDADE);
    if (tipo) q = q.eq("tipo", tipo);
    if (cursorLido) {
      q = q.or(
        `created_at.lt."${cursorLido.created_at}",and(created_at.eq."${cursorLido.created_at}",id.lt.${cursorLido.id})`,
      );
    }
    const { data, error } = await q
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(POR_PAGINA + 1);
    if (error) return falha();
    linhas = (data ?? []) as unknown as Novidade[];
  }

  const pagina = linhas.slice(0, POR_PAGINA);
  const ultima = pagina[pagina.length - 1];
  const temMais = linhas.length > POR_PAGINA;

  return ok(
    pagina.map((n) => ({ ...n, lida: lidas.has(n.id) })),
    {
      requestId,
      meta: {
        cursor:
          temMais && ultima
            ? Buffer.from(
                JSON.stringify({ created_at: ultima.created_at, id: ultima.id }),
              ).toString("base64url")
            : null,
        has_more: temMais,
        nao_lidas: naoLidas,
      },
    },
  );
}
