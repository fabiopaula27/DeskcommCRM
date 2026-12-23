/**
 * Consulta dos três blocos do Relatório de atendimento (migration 9136).
 *
 * Uma fonte só: as funções SQL `fn_rel_atend_*`. O painel (rotas) e o chat de IA
 * chamam `consultarBloco` — nunca o SQL por conta própria.
 *
 * As funções recusam quem não é manager/admin, MAS o admin client (service_role)
 * passa por elas: quem garante o papel é a rota (`requireRole("manager")`) e quem
 * garante a organização é o chamador, que passa `orgId` resolvido da sessão.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

const DIA_MS = 86_400_000;
const MAX_DIAS = 366;

export const CANAIS = ["whatsapp", "whatsapp_oficial", "instagram", "facebook"] as const;

export const filtrosSchema = z
  .object({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
    canal: z.enum(CANAIS).optional(),
    user_id: z.uuid().optional(),
    setor_id: z.uuid().optional(),
  })
  .superRefine((f, ctx) => {
    const de = Date.parse(f.from);
    const ate = Date.parse(f.to);
    if (!(ate > de)) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "to deve ser depois de from" });
    } else if (ate - de > MAX_DIAS * DIA_MS) {
      ctx.addIssue({ code: "custom", path: ["to"], message: `o período máximo é de ${MAX_DIAS} dias` });
    }
  });

export type FiltrosDoRelatorio = z.infer<typeof filtrosSchema>;

/** Mesma duração, imediatamente antes de `from`. Os demais filtros se mantêm. */
export function periodoAnterior(f: FiltrosDoRelatorio): FiltrosDoRelatorio {
  const de = Date.parse(f.from);
  const duracao = Date.parse(f.to) - de;
  return { ...f, from: new Date(de - duracao).toISOString(), to: new Date(de).toISOString() };
}

export type Bloco = "visao_geral" | "atendentes" | "canais";

const FUNCAO: Record<Bloco, string> = {
  visao_geral: "fn_rel_atend_visao_geral",
  atendentes: "fn_rel_atend_atendentes",
  canais: "fn_rel_atend_canais",
};

export type ResultadoDoBloco =
  | { ok: true; data: unknown }
  | { ok: false; motivo: "indisponivel" | "erro" };

export async function consultarBloco(
  admin: SupabaseClient,
  orgId: string,
  bloco: Bloco,
  f: FiltrosDoRelatorio,
  tz: string,
): Promise<ResultadoDoBloco> {
  const { data, error } = await admin.rpc(FUNCAO[bloco], {
    p_org: orgId,
    p_from: new Date(f.from).toISOString(),
    p_to: new Date(f.to).toISOString(),
    p_tz: tz,
    p_canal: f.canal ?? null,
    p_user: f.user_id ?? null,
    p_setor: f.setor_id ?? null,
  });
  if (error) {
    const code = (error as { code?: string }).code;
    if (code === "42883" || code === "PGRST202") return { ok: false, motivo: "indisponivel" };
    return { ok: false, motivo: "erro" };
  }
  return { ok: true, data };
}

/** Anexa `nome` (full_name, nunca e-mail) a cada linha de atendente. */
export async function comNomesDosAtendentes<T extends { user_id: string }>(
  linhas: readonly T[],
): Promise<Array<T & { nome: string | null }>> {
  const nomes = await nomesDosAtendentes(linhas.map((l) => l.user_id));
  return linhas.map((l) => ({ ...l, nome: nomes.get(l.user_id) ?? null }));
}
