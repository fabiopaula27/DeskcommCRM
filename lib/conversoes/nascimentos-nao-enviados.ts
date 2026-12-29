/**
 * Negócios que NASCERAM numa etapa com regra de conversão (Meta ou Google) e
 * nunca deixaram linha no livro-razão — o buraco anterior ao conserto
 * "negócio nascido em etapa com regra dispara o evento" (ef53d4e9). O reenvio
 * em lote (`listarReenviaveis`) só reenvia linha existente; estes não têm
 * linha nenhuma, então nunca entravam nele.
 *
 * A população é a do Rastreador: contatos do período com plataforma de anúncio
 * (`lerContatosDoPeriodo`) → os negócios deles → o `lead.created` que os fez
 * nascer (a etapa de nascimento vem do payload do evento, nunca da etapa de
 * agora). Fica de fora: quem já tem QUALQUER linha do evento da regra (enviado,
 * pulado ou com falha — o reenvio comum cuida desta), quem nasceu antes de a
 * regra existir (o consumidor pularia), e quem já tem pedido em curso.
 *
 * Enviar é emitir `ad_conversion.birth_backfill_requested`, que os consumidores
 * de etapa tratam EXATAMENTE como o `lead.created` original, com o momento
 * original. O `event_id` é o mesmo de sempre (`<lead>:<evento>`): se a
 * plataforma já tiver recebido, ela deduplica; e o consumidor relê o
 * livro-razão antes de enviar.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { lerContatosDoPeriodo } from "@/lib/relatorios/contatos-do-periodo";
import { lerEmPaginas } from "@/lib/supabase/ler-em-paginas";

import { listarRegrasGoogle } from "./regras-google";
import { dentroDoPrazoDaPlataforma } from "./prazo-da-plataforma";
import { listarRegrasMeta } from "./regras-meta";

export const EVENTO_DE_NASCIMENTO_PENDENTE = "ad_conversion.birth_backfill_requested";

const PEDACO = 200;
const TETO = 50_000;

export interface NascimentoNaoEnviado {
  leadId: string;
  stageId: string;
  ocorridoEm: string;
  plataforma: "meta_ads" | "google_ads";
  evento: string;
}

function emPedacos<T>(xs: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += PEDACO) out.push(xs.slice(i, i + PEDACO));
  return out;
}

export async function listarNascimentosNaoEnviados(
  admin: SupabaseClient,
  orgId: string,
  periodo: { from: Date; to: Date },
  filtros: { plataforma?: "" | "meta_ads" | "google_ads"; evento?: string } = {},
  opcoes: { agora?: Date; aoFicarForaDoPrazo?: (n: NascimentoNaoEnviado) => void } = {},
): Promise<NascimentoNaoEnviado[]> {
  const agora = opcoes.agora ?? new Date();
  const [meta, google] = await Promise.all([
    filtros.plataforma === "google_ads" ? [] : listarRegrasMeta(admin, orgId),
    filtros.plataforma === "meta_ads" ? [] : listarRegrasGoogle(admin, orgId),
  ]);
  const regras = [
    ...meta.filter((r) => r.enabled).map((r) => ({ ...r, plataforma: "meta_ads" as const })),
    ...google.filter((r) => r.enabled).map((r) => ({ ...r, plataforma: "google_ads" as const })),
  ].filter((r) => !filtros.evento || r.eventName === filtros.evento);
  if (regras.length === 0) return [];
  const porEtapa = new Map<string, typeof regras>();
  for (const r of regras) porEtapa.set(r.stageId, [...(porEtapa.get(r.stageId) ?? []), r]);

  const contatos = (await lerContatosDoPeriodo(admin, orgId, periodo)).filter((c) => c.ad_platform);
  if (contatos.length === 0) return [];

  const leads: string[] = [];
  for (const ids of emPedacos(contatos.map((c) => c.id))) {
    const { linhas } = await lerEmPaginas<{ id: string }>(
      (de, ate) =>
        admin
          .from("crm_leads")
          .select("id")
          .eq("organization_id", orgId)
          .in("contact_id", ids)
          .order("id", { ascending: true })
          .range(de, ate),
      TETO,
    );
    leads.push(...linhas.map((l) => l.id));
  }
  if (leads.length === 0) return [];

  const nascimentos = new Map<string, { stageId: string; ocorridoEm: string }>();
  const jaTem = new Set<string>();
  const emCurso = new Set<string>();
  for (const ids of emPedacos(leads)) {
    const [eventos, livro] = await Promise.all([
      lerEmPaginas<{ entity_id: string; event_type: string; status: string; payload: Record<string, unknown> | null; created_at: string }>(
        (de, ate) =>
          admin
            .from("event_log")
            .select("entity_id, event_type, status, payload, created_at")
            .eq("organization_id", orgId)
            .in("event_type", ["lead.created", EVENTO_DE_NASCIMENTO_PENDENTE])
            .in("entity_id", ids)
            .order("id", { ascending: true })
            .range(de, ate),
        TETO,
      ),
      lerEmPaginas<{ lead_id: string; event_name: string }>(
        (de, ate) =>
          admin
            .from("ad_conversion_dispatches")
            .select("lead_id, event_name")
            .eq("organization_id", orgId)
            .in("lead_id", ids)
            .order("id", { ascending: true })
            .range(de, ate),
        TETO,
      ),
    ]);
    for (const e of eventos.linhas) {
      if (e.event_type === EVENTO_DE_NASCIMENTO_PENDENTE) {
        if (e.status === "pending" || e.status === "processing") emCurso.add(e.entity_id);
        continue;
      }
      const etapa = e.payload?.stage_id;
      if (typeof etapa === "string" && !nascimentos.has(e.entity_id))
        nascimentos.set(e.entity_id, { stageId: etapa, ocorridoEm: e.created_at });
    }
    for (const l of livro.linhas) jaTem.add(`${l.lead_id}|${l.event_name}`);
  }

  const out: NascimentoNaoEnviado[] = [];
  for (const [leadId, n] of nascimentos) {
    if (emCurso.has(leadId)) continue;
    for (const r of porEtapa.get(n.stageId) ?? []) {
      if (jaTem.has(`${leadId}|${r.eventName}`)) continue;
      if (Date.parse(n.ocorridoEm) < Date.parse(r.configuredAt)) continue;
      const item = { leadId, stageId: n.stageId, ocorridoEm: n.ocorridoEm, plataforma: r.plataforma, evento: r.eventName };
      // Fora do prazo da plataforma nunca é emitido: viraria falha permanente.
      if (!dentroDoPrazoDaPlataforma(r.plataforma, n.ocorridoEm, agora)) {
        opcoes.aoFicarForaDoPrazo?.(item);
        continue;
      }
      out.push(item);
    }
  }
  return out.sort((a, b) => a.ocorridoEm.localeCompare(b.ocorridoEm) || a.leadId.localeCompare(b.leadId));
}

/** Um pedido por negócio: os consumidores de etapa decidem Meta e Google juntos. */
export function negociosDosNascimentos(itens: NascimentoNaoEnviado[]): NascimentoNaoEnviado[] {
  const vistos = new Set<string>();
  return itens.filter((i) => (vistos.has(i.leadId) ? false : (vistos.add(i.leadId), true)));
}
