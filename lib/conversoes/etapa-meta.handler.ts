/**
 * O consumidor das conversões de ETAPA da Meta (migration 0524).
 *
 * O par de `qualificacao.handler.ts`, que faz o mesmo para o Google: quando um
 * negócio entra numa etapa com regra da Meta ligada, o evento padrão escolhido
 * (`InitiateCheckout`, `LeadSubmitted`…) vai ao conjunto de dados da Meta — só
 * para quem veio de anúncio da Meta, pelo clique-para-WhatsApp ou pela página
 * com UTM da Meta (`leitura-da-atribuicao.ts`).
 *
 * As travas são as mesmas do Google, e na mesma ordem:
 *  - o que já foi enviado não sai de novo (sair e voltar à etapa não duplica);
 *  - movimento anterior à regra não envia (`configured_at`: ligar uma regra
 *    não despeja o histórico do funil na Meta);
 *  - a etapa precisa ser desta organização e estar aberta (ganho é a compra, e
 *    é do consumidor de venda; perda não é conversão).
 *
 * Entrar na etapa inclui NASCER nela (`lead.created`, etapa do payload ou do
 * lead). Pulo por motivo do lead (sem atribuição, anterior à regra…) deixa
 * linha `skipped` no livro-razão; um `sent` nunca vira `skipped`.
 *
 * O reenvio (`ad_conversion.retry_requested`) usa o RETRATO gravado no primeiro
 * envio — quando aconteceu e qual evento —, nunca a regra de agora.
 */
import { lerProvaMetaLeadSubmitted } from "@/lib/leads/prova-meta-lead-submitted";
import { ativacaoLeadMeta } from "@/lib/conversoes/ativacao-lead-meta";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { processarConversao } from "./envio.handler";
import { comoNascimento, etapaDoEvento, EVENTOS_DE_ENTRADA_NA_ETAPA } from "./etapa-do-evento";
import { lerRegistro, registraPulado } from "./registro-de-envio";
import { ehEventoDeEtapaMeta, lerRegraMetaDaEtapa } from "./regras-meta";

const KEY = "conversoes.etapa_meta";
const ignorar = (detail: string): HandlerResult => ({
  consumer_key: KEY,
  status: "skipped",
  detail,
});

async function enviar(
  row: EventRow,
  evento: `MetaEtapa:${string}`,
  ocorridoEm: string,
  eventoMeta: string,
): Promise<HandlerResult> {
  const resultado = await processarConversao(row, { ocorridoEm, evento, eventoMeta });
  return { ...resultado, consumer_key: KEY };
}

async function handle(original: EventRow): Promise<HandlerResult> {
  const row = comoNascimento(original);
  if (!row.entity_id) return ignorar("sem_entidade");
  const admin = createAdminClient();
  try {
    if (row.event_type === "ad_conversion.retry_requested") {
      const evento = row.payload.event_name;
      if (!ehEventoDeEtapaMeta(evento)) return ignorar("outro_evento");
      const registro = await lerRegistro(admin, row.organization_id, row.entity_id, evento);
      if (registro?.status === "sent") return ignorar("ja_enviada");
      if (!registro?.event_occurred_at || !registro.meta_event_name)
        return ignorar("sem_etapa_registrada");
      return await enviar(row, evento, registro.event_occurred_at, registro.meta_event_name);
    }

    if (row.event_type !== "lead.stage_changed" && row.event_type !== "lead.created")
      return ignorar("outro_evento");
    const etapaId = await etapaDoEvento(admin, row);
    if (!etapaId || !row.created_at || !Number.isFinite(Date.parse(row.created_at)))
      return ignorar("sem_etapa_ou_data");

    const regra = await lerRegraMetaDaEtapa(admin, row.organization_id, etapaId);
    if (!regra || !regra.enabled) return ignorar("etapa_sem_regra_meta");
    if (!ehEventoDeEtapaMeta(regra.eventName)) return ignorar("regra_invalida");

    // Nascer numa etapa cuja regra manda LeadSubmitted, com o envio de lead
    // novo da Meta ligado (nascimento-meta.handler.ts), contaria o lead duas
    // vezes na Meta com event_ids diferentes: quem manda é o de lead novo.
    if (row.event_type === "lead.created" && regra.metaEvent === "LeadSubmitted") {
      // Só quando o de lead novo de fato cobre ESTE lead: ele exige a prova de
      // nascimento pela conversa; lead de formulário/API segue pela etapa.
      const { data: lead, error: erroLead } = await admin
        .from("crm_leads")
        .select("source_metadata")
        .eq("organization_id", row.organization_id)
        .eq("id", row.entity_id)
        .maybeSingle();
      if (erroLead) throw erroLead;
      const coberto = lerProvaMetaLeadSubmitted(
        (lead as { source_metadata?: unknown } | null)?.source_metadata,
      );
      const { data: org, error: erroOrg } = await admin
        .from("organizations")
        .select("meta_lead_birth_enabled_at")
        .eq("id", row.organization_id)
        .maybeSingle();
      if (erroOrg) throw erroOrg;
      const ativado = (org as { meta_lead_birth_enabled_at?: unknown } | null)
        ?.meta_lead_birth_enabled_at;
      if (coberto && ativacaoLeadMeta(ativado) !== null) return ignorar("lead_novo_ja_envia");
    }

    const registro = await lerRegistro(admin, row.organization_id, row.entity_id, regra.eventName);
    if (registro?.status === "sent") return ignorar("ja_enviada");
    if (registro?.event_occurred_at && registro.meta_event_name)
      return await enviar(
        row,
        regra.eventName,
        registro.event_occurred_at,
        registro.meta_event_name,
      );

    if (Date.parse(row.created_at) < Date.parse(regra.configuredAt)) {
      // Pulo do lead: fica no livro-razão, SEM o retrato (momento/evento), para
      // que uma entrada futura já com a regra envie com o momento novo — e o
      // reenvio desta linha não ache o que mandar.
      await registraPulado(admin, {
        organizationId: row.organization_id,
        leadId: row.entity_id,
        plataforma: "meta_ads",
        evento: regra.eventName,
        motivo: "anterior_a_configuracao",
        eventoId: `${row.entity_id}:${regra.eventName}`,
      });
      return ignorar("anterior_a_configuracao");
    }

    const { data: etapa, error: erroEtapa } = await admin
      .from("crm_stages")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("id", etapaId)
      .eq("is_won", false)
      .eq("is_lost", false)
      .maybeSingle();
    if (erroEtapa) throw erroEtapa;
    if (!etapa) return ignorar("etapa_invalida");

    return await enviar(row, regra.eventName, row.created_at, regra.metaEvent);
  } catch {
    return {
      consumer_key: KEY,
      status: "retry",
      retry_at: new Date(Date.now() + 300_000).toISOString(),
      detail: "Não foi possível processar o evento de etapa da Meta. Nova tentativa agendada.",
    };
  }
}

export const conversaoDeEtapaMetaHandler: EventHandler = {
  key: KEY,
  naOrgParada: "pula",
  events: [
    ...EVENTOS_DE_ENTRADA_NA_ETAPA,
    "ad_conversion.retry_requested",
    "ad_conversion.birth_backfill_requested",
  ],
  handle,
};
