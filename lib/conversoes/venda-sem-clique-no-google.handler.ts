/**
 * O envio da venda SEM clique ao Google Ads, pelo telefone em hash
 * (`venda-sem-clique-no-google.ts`). Mesmas portas do envio normal; registro
 * próprio no livro-razão (`PurchaseSemCliqueGoogle`).
 *
 * O Data Manager responde com protocolo (processamento assíncrono): o protocolo
 * fica no registro e a próxima rodada CONSULTA em vez de reenviar.
 */
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { lerCredencial } from "@/lib/plataformas-de-anuncio/credenciais";
import { transporteDe } from "@/lib/plataformas-de-anuncio/registry";
import type { ResultadoDeEnvio } from "@/lib/plataformas-de-anuncio/types";
import { createAdminClient } from "@/lib/supabase/admin";

import { lerAtribuicao } from "./leitura-da-atribuicao";
import { lerRegistro, registraEnvio } from "./registro-de-envio";
import {
  EVENTO_VENDA_SEM_CLIQUE_GOOGLE,
  entraNaVendaSemClique,
  lerVendaSemCliqueNoGoogle,
} from "./venda-sem-clique-no-google";

const CONSUMER_KEY = "conversoes.venda_sem_clique_google";
const ESPERA_MS = 5 * 60 * 1000;
const UM_DIA_MS = 24 * 60 * 60 * 1000;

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

export async function processarVendaSemClique(row: EventRow): Promise<HandlerResult> {
  if (!row.entity_id) return ok("skipped", "sem_entidade");
  const admin = createAdminClient();

  if (!(await lerVendaSemCliqueNoGoogle(admin, row.organization_id))) return ok("skipped", "chave_desligada");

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

  const registro = await lerRegistro(admin, row.organization_id, lead.id, EVENTO_VENDA_SEM_CLIQUE_GOOGLE);
  if (registro?.status === "sent") return ok("skipped", "ja_enviada");

  const leitura = await lerAtribuicao(admin, row.organization_id, lead.contact_id);
  if (!entraNaVendaSemClique(leitura.temAtribuicao ? leitura.atribuicao.plataforma : null))
    return ok("skipped", "tem_clique_google");

  const { data: contato, error: erroContato } = await admin
    .from("contacts")
    .select("phone_number")
    .eq("id", lead.contact_id)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (erroContato) return depois(`leitura do contato falhou: ${erroContato.message}`);
  const telefone =
    (contato as { phone_number: string | null } | null)?.phone_number?.replace(/\D/g, "") || null;

  let valor: number | null = lead.value_cents !== null && lead.value_cents > 0 ? lead.value_cents : null;
  const moeda = lead.currency ?? "BRL";
  const registra = (
    status: "sent" | "skipped" | "error",
    motivo: string | null,
    detalhe?: string,
    protocolo?: string | null,
    solicitadoEm?: string | null,
  ) =>
    registraEnvio(admin, {
      organizationId: row.organization_id,
      leadId: lead.id,
      plataforma: "google_ads",
      evento: EVENTO_VENDA_SEM_CLIQUE_GOOGLE,
      status,
      motivo,
      eventoId: `${lead.id}:${EVENTO_VENDA_SEM_CLIQUE_GOOGLE}`,
      valorCentavos: valor,
      moeda,
      detalhe: detalhe ?? "Sem clique do Google: enviada pelo telefone criptografado.",
      protocolo,
      solicitadoEm,
    });

  if (!telefone) {
    await registra("skipped", "sem_telefone");
    return ok("skipped", "sem_telefone");
  }

  const credencial = await lerCredencial(admin, row.organization_id, "google_ads", { exigirAcaoDeVenda: true });
  if (!credencial.ok) {
    if (credencial.motivo === "leitura_indisponivel") return depois("leitura da conexão indisponível");
    await registra("skipped", credencial.motivo);
    return ok("skipped", credencial.motivo);
  }
  const google = credencial.credencial.google;
  // Sem o telefone ligado, o evento sairia sem identificador nenhum.
  if (!google?.enviarTelefone) {
    await registra("skipped", "telefone_desligado", 'Ligue "Enviar o telefone do contato criptografado" no Google Ads.');
    return ok("skipped", "telefone_desligado");
  }
  const modo = google.modoDeValorDaVenda ?? "obrigatorio";
  if (valor === null && modo === "obrigatorio") {
    await registra("skipped", "sem_valor");
    return ok("skipped", "sem_valor");
  }
  if (modo === "nunca") valor = null;

  const transporte = transporteDe("google_ads");
  if (!transporte) return ok("skipped", "plataforma_sem_transporte");

  const resultado: ResultadoDeEnvio =
    registro?.remote_request_id && transporte.consultar
      ? await transporte.consultar(credencial.credencial, registro.remote_request_id)
      : await transporte.enviar(credencial.credencial, {
          organizationId: row.organization_id,
          leadId: lead.id,
          evento: "Purchase",
          eventoId: `${lead.id}:${EVENTO_VENDA_SEM_CLIQUE_GOOGLE}`,
          ocorridoEm: new Date(lead.closed_at ?? row.created_at ?? Date.now()),
          cliqueDeOrigem: "",
          telefone,
          valorCentavos: valor,
          moeda,
          eventoNaPlataforma: null,
        });

  if (resultado.tipo === "processando") {
    const solicitadoEm =
      registro?.remote_request_id === resultado.protocolo
        ? (registro.remote_requested_at ?? new Date().toISOString())
        : new Date().toISOString();
    const vencido = Date.now() - new Date(solicitadoEm).getTime() > UM_DIA_MS;
    await registra(
      "skipped",
      vencido ? "processamento_demorado" : "aguardando_processamento",
      resultado.detalhe,
      resultado.protocolo,
      solicitadoEm,
    );
    return vencido ? ok("skipped", "processamento_demorado") : depois(resultado.detalhe);
  }
  if (resultado.tipo === "ok") {
    if (credencial.credencial.testEventCode) {
      await registra("skipped", "evento_de_teste", "Evento recebido em modo de teste.");
      return ok("skipped", "evento_de_teste");
    }
    await registra("sent", null, resultado.detalhe);
    return ok("ok", "venda sem clique reportada ao Google");
  }
  if (resultado.tipo === "transitorio") {
    await registra("skipped", "nova_tentativa_agendada", resultado.detalhe);
    return depois(resultado.detalhe, resultado.tentarEmMs);
  }
  await registra("error", "recusado_pela_plataforma", resultado.detalhe, resultado.rejeicaoConfirmada ? null : undefined);
  return ok("skipped", "recusado_pela_plataforma");
}

export const vendaSemCliqueNoGoogleHandler: EventHandler = {
  key: CONSUMER_KEY,
  naOrgParada: "pula",
  events: ["lead.won", "lead.stage_changed"],
  async handle(row) {
    try {
      return await processarVendaSemClique(row);
    } catch {
      return depois("Falha ao ler ou registrar a venda sem clique. Nova tentativa agendada.");
    }
  },
};
