/**
 * "Verificar envio" (aba Diagnóstico de Configurações › Conversões).
 *
 * O Rastreador mostra 70 leads da Meta e 40 envios, e a pessoa não sabe se a
 * diferença é normal. Aqui cada lead rastreado da plataforma cai em UM motivo,
 * e os motivos somam o total. Evento ≠ lead: só vira evento quem passou por um
 * momento com regra ligada, depois da regra — quem nunca passou fica em
 * "nunca", e isso não é erro.
 *
 * "Lead rastreado" é EXATAMENTE a definição do Rastreador
 * (`lib/relatorios/rastreador-carga.ts`): contato criado no período com
 * `source_metadata->>ad_platform` da plataforma. Mesma consulta, mesmo número.
 * Toda leitura filtra a organização recebida (da sessão, nunca do pedido).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { MOTIVOS_DE_PULO_DO_LEAD } from "./registro-de-envio";
import { MOTIVOS_AGUARDANDO } from "./historico";
import { PLATAFORMAS, type Plataforma } from "@/lib/relatorios/rastreador";
import { lerContatosDoPeriodo } from "@/lib/relatorios/contatos-do-periodo";
import { lerEmPaginas } from "@/lib/supabase/ler-em-paginas";

export const BALDES = [
  "enviados",
  "aguardando_ou_erro",
  ...MOTIVOS_DE_PULO_DO_LEAD.map((m) => `pulado_${m}` as const),
  "pulado_outro",
  "nunca",
] as const;
export type Balde = (typeof BALDES)[number];

export interface ContatoRastreado {
  id: string;
  name: string | null;
  created_at: string;
  ad_platform: string | null;
}
export interface LeadDoContato {
  id: string;
  contact_id: string | null;
  title: string | null;
}
export interface EnvioDoLead {
  lead_id: string;
  platform: string;
  status: string;
  reason: string | null;
}
export interface ItemDaVerificacao {
  /** Null quando o contato não tem negócio: aparece pelo nome, sem link. */
  leadId: string | null;
  titulo: string | null;
}
export interface BaldeDaVerificacao {
  balde: Balde;
  total: number;
  /** Até `ITENS_POR_BALDE` negócios, para abrir. */
  itens: ItemDaVerificacao[];
}
export interface VerificacaoDaPlataforma {
  rastreados: number;
  baldes: BaldeDaVerificacao[];
}
export type Verificacao = Record<Plataforma, VerificacaoDaPlataforma>;

const ITENS_POR_BALDE = 200;
const TETO = 50_000;
const LOTE_IN = 300;

function baldeDoEnvio(e: EnvioDoLead): Balde {
  if (e.status === "sent") return "enviados";
  if (e.status === "skipped" && !(e.reason && (MOTIVOS_AGUARDANDO as readonly string[]).includes(e.reason))) {
    const m = MOTIVOS_DE_PULO_DO_LEAD.find((x) => x === e.reason);
    return m ? `pulado_${m}` : "pulado_outro";
  }
  return "aguardando_ou_erro";
}

/** Menor = vence: um lead com um envio aceito está "enviado", ainda que outro tenha falhado. */
const PRIORIDADE = new Map<Balde, number>(BALDES.map((b, i) => [b, i]));

export function repartirVerificacao(entrada: {
  contatos: ContatoRastreado[];
  leads: LeadDoContato[];
  envios: EnvioDoLead[];
}): Verificacao {
  const leadsPorContato = new Map<string, LeadDoContato[]>();
  for (const l of entrada.leads) {
    if (!l.contact_id) continue;
    const lista = leadsPorContato.get(l.contact_id) ?? [];
    lista.push(l);
    leadsPorContato.set(l.contact_id, lista);
  }
  const enviosPorLead = new Map<string, EnvioDoLead[]>();
  for (const e of entrada.envios) {
    const lista = enviosPorLead.get(e.lead_id) ?? [];
    lista.push(e);
    enviosPorLead.set(e.lead_id, lista);
  }

  const saida = {} as Verificacao;
  for (const p of PLATAFORMAS) {
    const baldes = new Map<Balde, BaldeDaVerificacao>(
      BALDES.map((b) => [b, { balde: b, total: 0, itens: [] }]),
    );
    let rastreados = 0;
    for (const c of entrada.contatos) {
      if (c.ad_platform !== p) continue;
      rastreados++;
      const seus = leadsPorContato.get(c.id) ?? [];
      let melhor: { balde: Balde; lead: LeadDoContato } | null = null;
      for (const l of seus)
        for (const e of enviosPorLead.get(l.id) ?? []) {
          if (e.platform !== p) continue;
          const b = baldeDoEnvio(e);
          if (!melhor || PRIORIDADE.get(b)! < PRIORIDADE.get(melhor.balde)!) melhor = { balde: b, lead: l };
        }
      const balde = baldes.get(melhor?.balde ?? "nunca")!;
      balde.total++;
      if (balde.itens.length < ITENS_POR_BALDE) {
        const lead = melhor?.lead ?? seus[0];
        balde.itens.push(lead ? { leadId: lead.id, titulo: lead.title } : { leadId: null, titulo: c.name });
      }
    }
    saida[p] = { rastreados, baldes: [...baldes.values()].filter((b) => b.total > 0) };
  }
  return saida;
}

function emLotes<T>(lista: T[]): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < lista.length; i += LOTE_IN) lotes.push(lista.slice(i, i + LOTE_IN));
  return lotes;
}

/** Lê e reparte. Lança em falha de leitura: número parcial aqui mentiria. */
export async function lerVerificacao(
  admin: SupabaseClient,
  organizationId: string,
  periodo: { from: Date; to: Date },
): Promise<Verificacao> {
  // A MESMA consulta do Rastreador (contatos-do-periodo.ts), paginada.
  let todos: ContatoRastreado[];
  try {
    todos = await lerContatosDoPeriodo(admin, organizationId, periodo);
  } catch {
    throw new Error("Não foi possível ler os leads rastreados.");
  }
  const rastreados = todos.filter((c) => c.ad_platform === "meta_ads" || c.ad_platform === "google_ads");

  const leads: LeadDoContato[] = [];
  for (const ids of emLotes(rastreados.map((c) => c.id))) {
    const r = await lerEmPaginas<LeadDoContato>(
      (de, ate) =>
        admin
          .from("crm_leads")
          .select("id, contact_id, title")
          .eq("organization_id", organizationId)
          .in("contact_id", ids)
          .order("id", { ascending: true })
          .range(de, ate),
      TETO,
    ).catch(() => null);
    if (!r) throw new Error("Não foi possível ler os negócios dos leads rastreados.");
    leads.push(...r.linhas);
  }

  const envios: EnvioDoLead[] = [];
  for (const ids of emLotes(leads.map((l) => l.id))) {
    const r = await lerEmPaginas<EnvioDoLead>(
      (de, ate) =>
        admin
          .from("ad_conversion_dispatches")
          .select("lead_id, platform, status, reason")
          .eq("organization_id", organizationId)
          .in("lead_id", ids)
          .order("id", { ascending: true })
          .range(de, ate),
      TETO,
    ).catch(() => null);
    if (!r) throw new Error("Não foi possível ler os envios dos leads rastreados.");
    envios.push(...r.linhas);
  }

  return repartirVerificacao({ contatos: rastreados, leads, envios });
}
