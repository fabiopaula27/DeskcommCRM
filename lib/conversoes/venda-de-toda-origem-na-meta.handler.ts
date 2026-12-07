/**
 * O envio A MAIS da venda para a Meta quando o lead não veio dela
 * (`venda-de-toda-origem-na-meta.ts`). Escuta as mesmas portas do envio normal
 * (`envio.handler.ts`): `lead.won` e `lead.stage_changed` — o banco é a verdade,
 * o payload é dica.
 *
 * Um registro próprio no livro-razão (`PurchaseOutraOrigem`), então o envio
 * normal da origem e este não disputam a mesma linha.
 */
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { lerCredencial } from "@/lib/plataformas-de-anuncio/credenciais";
import { transporteDe } from "@/lib/plataformas-de-anuncio/registry";
import { createAdminClient } from "@/lib/supabase/admin";

import { lerAtribuicao } from "./leitura-da-atribuicao";
import { lerRegistro, registraEnvio } from "./registro-de-envio";
import {
  EVENTO_VENDA_DE_OUTRA_ORIGEM,
  lerVendaDeTodaOrigem,
  origemParaAMeta,
} from "./venda-de-toda-origem-na-meta";

const CONSUMER_KEY = "conversoes.venda_de_toda_origem_meta";
const ESPERA_MS = 5 * 60 * 1000;

const ok = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
});
const depois = (detail: string, ms = ESPERA_MS): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status: "retry",
  retry_at: new Date(Date.now() + ms).toISOString(),
  detail,
});

export async function processarVendaDeTodaOrigem(row: EventRow): Promise<HandlerResult> {
  if (!row.entity_id) return ok("skipped", "sem_entidade");
  const admin = createAdminClient();

  if (!(await lerVendaDeTodaOrigem(admin, row.organization_id))) return ok("skipped", "chave_desligada");

  // ⚠️ service role: organização junto do id, sempre.
  const { data, error } = await admin
    .from("crm_leads")
    .select("id, status, value_cents, currency, closed_at, contact_id")
    .eq("id", row.entity_id)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (error) return depois(`leitura do lead falhou: ${error.message}`);
  if (!data) return ok("skipped", "lead_inexistente");
  const lead = data as {
    id: string;
    status: string;
    value_cents: number | null;
    currency: string | null;
    closed_at: string | null;
    contact_id: string | null;
  };
  if (lead.status !== "won") return ok("skipped", "nao_e_ganho");
  if (!lead.contact_id) return ok("skipped", "sem_contato");

  const registro = await lerRegistro(admin, row.organization_id, lead.id, EVENTO_VENDA_DE_OUTRA_ORIGEM);
  if (registro?.status === "sent") return ok("skipped", "ja_enviada");

  // A MESMA leitura do envio normal decide se o lead é da Meta — inclusive o
  // lead de página com UTM da Meta, que não tem `ad_platform = meta_ads`.
  const leitura = await lerAtribuicao(admin, row.organization_id, lead.contact_id);
  const origem = origemParaAMeta(leitura.temAtribuicao ? leitura.atribuicao.plataforma : null);
  if (origem === null) return ok("skipped", "origem_meta");

  const { data: contato, error: erroContato } = await admin
    .from("contacts")
    .select("phone_number")
    .eq("id", lead.contact_id)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (erroContato) return depois(`leitura do contato falhou: ${erroContato.message}`);
  const telefone =
    (contato as { phone_number: string | null } | null)?.phone_number?.replace(/\D/g, "") || null;

  const valor = lead.value_cents !== null && lead.value_cents > 0 ? lead.value_cents : null;
  const moeda = lead.currency ?? "BRL";
  const registra = (status: "sent" | "skipped" | "error", motivo: string | null, detalhe?: string) =>
    registraEnvio(admin, {
      organizationId: row.organization_id,
      leadId: lead.id,
      plataforma: "meta_ads",
      evento: EVENTO_VENDA_DE_OUTRA_ORIGEM,
      status,
      motivo,
      eventoId: `${lead.id}:${EVENTO_VENDA_DE_OUTRA_ORIGEM}`,
      valorCentavos: valor,
      moeda,
      detalhe: detalhe ?? `Origem do lead: ${origem === "google_ads" ? "Google Ads" : "outra (WhatsApp/orgânico)"}`,
    });

  if (!telefone) {
    await registra("skipped", "sem_telefone");
    return ok("skipped", "sem_telefone");
  }
  // A Meta exige valor na compra; mandar zero ensinaria que a venda não vale nada.
  if (valor === null) {
    await registra("skipped", "sem_valor");
    return ok("skipped", "sem_valor");
  }

  const credencial = await lerCredencial(admin, row.organization_id, "meta_ads", { exigirAcaoDeVenda: true });
  if (!credencial.ok) {
    if (credencial.motivo === "leitura_indisponivel") return depois("leitura da conexão indisponível");
    await registra("skipped", credencial.motivo);
    return ok("skipped", credencial.motivo);
  }
  const transporte = transporteDe("meta_ads");
  if (!transporte) return ok("skipped", "plataforma_sem_transporte");

  const resultado = await transporte.enviar(credencial.credencial, {
    organizationId: row.organization_id,
    leadId: lead.id,
    evento: "Purchase",
    eventoId: `${lead.id}:${EVENTO_VENDA_DE_OUTRA_ORIGEM}`,
    ocorridoEm: new Date(lead.closed_at ?? row.created_at ?? Date.now()),
    cliqueDeOrigem: "",
    telefone,
    valorCentavos: valor,
    moeda,
    eventoNaPlataforma: null,
    origemDoLead: origem,
  });

  if (resultado.tipo === "ok") {
    if (credencial.credencial.testEventCode) {
      await registra("skipped", "evento_de_teste", "Evento recebido em modo de teste.");
      return ok("skipped", "evento_de_teste");
    }
    await registra("sent", null);
    return ok("ok", `venda de outra origem reportada à Meta (${origem})`);
  }
  if (resultado.tipo === "transitorio" || resultado.tipo === "processando") {
    await registra("skipped", "nova_tentativa_agendada", resultado.detalhe);
    return depois(resultado.detalhe, resultado.tipo === "transitorio" ? resultado.tentarEmMs : undefined);
  }
  await registra("error", "recusado_pela_plataforma", resultado.detalhe);
  return ok("skipped", "recusado_pela_plataforma");
}

export const vendaDeTodaOrigemNaMetaHandler: EventHandler = {
  key: CONSUMER_KEY,
  naOrgParada: "pula",
  events: ["lead.won", "lead.stage_changed"],
  async handle(row) {
    try {
      return await processarVendaDeTodaOrigem(row);
    } catch {
      return depois("Falha ao ler ou registrar a venda de outra origem. Nova tentativa agendada.");
    }
  },
};
