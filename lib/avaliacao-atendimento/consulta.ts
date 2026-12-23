/** Leitura das avaliações de atendimento: tipo da API, filtros (Zod) e resolução de nomes. */
import { z } from "zod";

import type { Classificacao } from "./nota";
import type { Tempos } from "./tempos";

export type AvaliacaoDoAtendimento = {
  id: string;
  system_agent_id: string | null;
  conversation_id: string;
  lead_id: string | null;
  contact_id: string | null;
  user_id: string | null;
  user_nome: string | null;
  contato_nome: string | null;
  tipo_atendimento: string | null;
  perfis: string[];
  nota_geral: number | null;
  classificacao: Classificacao | null;
  notas: {
    por_perfil?: Record<string, Record<string, number>>;
    nota_por_perfil?: Record<string, number>;
  };
  pontos_positivos: unknown[];
  pontos_negativos: unknown[];
  evidencias: unknown[];
  falhas: unknown[];
  recomendacoes: unknown[];
  tempos: Partial<Tempos>;
  confianca: number | null;
  status: "concluida" | "pendente" | "revisada";
  ultima_mensagem_em: string | null;
  modelo: string | null;
  created_at: string;
};

export const COLUNAS_DA_AVALIACAO =
  "id, system_agent_id, conversation_id, lead_id, contact_id, user_id, tipo_atendimento, perfis, nota_geral, classificacao, notas, pontos_positivos, pontos_negativos, evidencias, falhas, recomendacoes, tempos, confianca, status, ultima_mensagem_em, modelo, created_at";

const LOTE_DO_AUTH = 5;
/** Banco sem a migration 9135: a tabela não existe (Postgres 42P01 / PostgREST PGRST205). */
export function tabelaInexistente(e: { code?: string; message?: string } | null | undefined): boolean {
  if (!e) return false;
  return (
    e.code === "42P01" ||
    e.code === "PGRST205" ||
    /does not exist|could not find the table/i.test(e.message ?? "")
  );
}

export const LIMITE_PADRAO = 50;
export const LIMITE_MAXIMO = 200;

const uuid = z.string().uuid();
const data = z.string().datetime({ offset: true });

export const filtrosDaListaSchema = z
  .object({
    conversation_id: uuid.optional(),
    lead_id: uuid.optional(),
    system_agent_id: uuid.optional(),
    from: data.optional(),
    to: data.optional(),
    limit: z.coerce.number().int().min(1).max(LIMITE_MAXIMO).default(LIMITE_PADRAO),
  })
  .refine((f) => !f.from || !f.to || Date.parse(f.from) <= Date.parse(f.to), {
    message: "from deve ser anterior ou igual a to.",
  })
  .refine((f) => f.conversation_id || f.lead_id || f.system_agent_id || f.from || f.to, {
    message: "Informe conversation_id, lead_id, system_agent_id ou um período (from/to).",
  });

export type FiltrosDaLista = z.infer<typeof filtrosDaListaSchema>;

type Linha = Omit<AvaliacaoDoAtendimento, "user_nome" | "contato_nome" | "nota_geral" | "confianca"> & {
  nota_geral: number | string | null;
  confianca: number | string | null;
};

const num = (v: number | string | null): number | null => (v === null || v === undefined ? null : Number(v));

export function montarAvaliacao(
  l: Linha,
  nomes: { users: Map<string, string | null>; contatos: Map<string, string | null> },
): AvaliacaoDoAtendimento {
  return {
    ...l,
    nota_geral: num(l.nota_geral),
    confianca: num(l.confianca),
    user_nome: l.user_id ? (nomes.users.get(l.user_id) ?? null) : null,
    contato_nome: l.contact_id ? (nomes.contatos.get(l.contact_id) ?? null) : null,
  };
}

type Cliente = {
  from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  auth: { admin: { getUserById: (id: string) => Promise<{ data?: { user?: { user_metadata?: Record<string, unknown>; email?: string } | null } | null }> } };
};

/** Nomes de quem atendeu e dos contatos — sempre filtrando a organização. */
export async function resolverNomes(
  admin: Cliente,
  organizationId: string,
  linhas: Array<{ user_id: string | null; contact_id: string | null }>,
) {
  const userIds = [...new Set(linhas.map((l) => l.user_id).filter((x): x is string => !!x))];
  const contactIds = [...new Set(linhas.map((l) => l.contact_id).filter((x): x is string => !!x))];
  const users = new Map<string, string | null>();
  const contatos = new Map<string, string | null>();

  if (contactIds.length > 0) {
    const { data } = await admin
      .from("contacts")
      .select("id, name")
      .eq("organization_id", organizationId)
      .in("id", contactIds);
    for (const c of (data ?? []) as Array<{ id: string; name: string | null }>) contatos.set(c.id, c.name);
  }
  if (userIds.length > 0) {
    // Só quem é (ou foi) membro desta organização tem o nome resolvido.
    const { data: membros } = await admin
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", organizationId)
      .in("user_id", userIds);
    const daOrg = [...new Set(((membros ?? []) as Array<{ user_id: string }>).map((m) => m.user_id))];
    // O nome mora só em auth.users (user_metadata): não há tabela pública com ele.
    // Lotes pequenos, para não abrir dezenas de chamadas simultâneas ao Auth.
    for (let i = 0; i < daOrg.length; i += LOTE_DO_AUTH) {
      await Promise.all(
        daOrg.slice(i, i + LOTE_DO_AUTH).map(async (id) => {
          try {
            const { data } = await admin.auth.admin.getUserById(id);
            const u = data?.user;
            users.set(id, (u?.user_metadata?.full_name as string | undefined) ?? u?.email ?? null);
          } catch {
            users.set(id, null);
          }
        }),
      );
    }
  }
  return { users, contatos };
}
