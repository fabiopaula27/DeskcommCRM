/**
 * AVISO DE MENSAGEM ATENDENTE — o WhatsApp de cada pessoa da equipe adicionada
 * a uma REUNIÃO EM GRUPO é avisado quando ela é marcada, remarcada ou cancelada.
 *
 * ## De onde vem o gatilho
 *
 * Não há evento próprio do grupo. O handler consome os MESMOS três eventos do
 * aviso ao dono (`EVENTOS_DO_AVISO_DE_AGENDAMENTO`) e só age quando o
 * agendamento do evento é a linha PRINCIPAL de um grupo
 * (`calendar_meeting_groups.primary_appointment_id`). As linhas extras emitem
 * os mesmos eventos e são ignoradas — senão um grupo de cinco contatos avisaria
 * cada atendente cinco vezes.
 *
 * Uma ação = um evento na principal: remarcar é `appointment.rescheduled` na
 * MESMA linha (`fn_calendar_meeting_group_change` muda a linha, não cancela e
 * recria), e cancelar é `appointment.cancelled`. Nunca sai o par
 * "cancelado" + "marcado" para uma remarcação.
 *
 * ## A corrida da criação
 *
 * A principal nasce e emite `appointment.created` ANTES de
 * `fn_calendar_meeting_group_create` ligar o grupo e gravar as pessoas da
 * equipe. Por isso, num `created` sem grupo, o handler pede outra rodada até
 * `ESPERA_PELO_GRUPO_MS` depois da emissão; passado isso, o agendamento é
 * individual e o evento é pulado. Quem lê as pessoas é a rodada que envia —
 * nunca a emissão.
 *
 * ## Idempotência
 *
 * Uma entrega `tipo = 'atendente'` por (evento, destino) em
 * `entregas_de_aviso_de_agendamento` (índice da migration 9123). Como cada ação
 * do grupo é exatamente um evento da principal, isso é a chave
 * `(grupo, ação, revisão)` da spec: o mesmo evento drenado de novo não reenvia.
 *
 * ## Madrugada
 *
 * Das 22h às 7h no fuso da organização não sai aviso: a rodada é adiada para as
 * 7h, sem reivindicar entrega. Às 7h, um "marcado" de algo já cancelado é pulado.
 *
 * NENHUM DESFECHO É `error` por estado do mundo — mesma razão do aviso ao dono.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { instanteDe, partesNoFuso } from "@/lib/agenda/fuso";
import { ADIAMENTO_DO_CANAL_MS, ADIAMENTO_DO_DRENO_EM_REQUEST_MS, JANELA_DE_REIVINDICACAO_MS, TETO_ABSOLUTO_DE_TENTATIVAS } from "@/lib/escalacao/aviso-ao-suporte";
import type { EventRow } from "@/lib/event-log/dispatcher";

import {
  type AvisoDeAgendamentoDb,
  type AvisoDeAgendamentoDeps,
  type DesfechoDoAvisoDeAgendamento,
  type EntregaDeAgendamento,
  condenaCom,
  ehMadrugada,
  entregaDoAviso,
  HORA_DO_RESUMO,
} from "./aviso-de-agendamento";
import { renderizarAvisoAoAtendente, type AcaoDoAvisoAoAtendente } from "./texto-do-aviso-ao-atendente";
import {
  EVENTOS_DO_AVISO_DE_AGENDAMENTO,
  type EventoDoAvisoDeAgendamento,
} from "./vocabulario-do-aviso-de-agendamento";

export const AVISO_AO_ATENDENTE_HANDLER_KEY = "agenda-aviso-ao-atendente.v1";

export {
  MARCADORES_DO_AVISO_AO_ATENDENTE,
  TAMANHO_MAXIMO_DO_TEMPLATE,
  TEMPLATE_PADRAO_DO_AVISO_AO_ATENDENTE,
  renderizarAvisoAoAtendente,
  type AcaoDoAvisoAoAtendente,
  type ValoresDoAvisoAoAtendente,
} from "./texto-do-aviso-ao-atendente";

/** Quanto tempo depois do `created` o grupo ainda pode aparecer (ver o cabeçalho). */
export const ESPERA_PELO_GRUPO_MS = 2 * 60 * 1000;
/** A próxima rodada enquanto o grupo não aparece. */
export const INTERVALO_DE_ESPERA_PELO_GRUPO_MS = 20 * 1000;
/**
 * Teto de idade do evento. Maior que o do aviso ao dono (30 min) porque a
 * madrugada adia até 9h: um evento das 22h sai às 7h.
 */
export const IDADE_MAXIMA_DO_EVENTO_DO_ATENDENTE_MS = 12 * 60 * 60 * 1000;

const ACOES_DE_AUDITORIA = {
  enviado: "agenda.aviso_atendente_enviado",
  falhou: "agenda.aviso_atendente_falhou",
} as const;

const ACAO_DO_EVENTO: Record<EventoDoAvisoDeAgendamento, AcaoDoAvisoAoAtendente> = {
  "appointment.created": "marcado",
  "appointment.rescheduled": "remarcado",
  "appointment.cancelled": "cancelado",
};

/** Data e hora de parede no fuso da organização: `dd/mm/aaaa` e `HH:MM`. */
export function dataEHora(instante: Date, fuso: string): { data: string; hora: string } {
  const p = partesNoFuso(instante, fuso);
  const d2 = (n: number) => String(n).padStart(2, "0");
  return { data: `${d2(p.dia)}/${d2(p.mes)}/${p.ano}`, hora: `${d2(p.hora)}:${d2(p.minuto)}` };
}

/** O próximo 7h local — a hora em que a madrugada termina. */
export function proximaHoraDoAviso(agora: Date, fuso: string): Date {
  const p = partesNoFuso(agora, fuso);
  const hoje = instanteDe({ ano: p.ano, mes: p.mes, dia: p.dia, hora: HORA_DO_RESUMO }, fuso);
  if (hoje.getTime() > agora.getTime()) return hoje;
  const amanha = partesNoFuso(new Date(hoje.getTime() + 36 * 60 * 60 * 1000), fuso);
  return instanteDe({ ano: amanha.ano, mes: amanha.mes, dia: amanha.dia, hora: HORA_DO_RESUMO }, fuso);
}

export interface ConfigDoAvisoAoAtendente {
  ligado: boolean;
  template: string | null;
  /** A conexão EM VIGOR do aviso de agendamento (já resolvido "usar o do aviso de caso"). */
  channel_session_id: string | null;
}

export interface AgendamentoDoAvisoAoAtendente {
  id: string;
  status: string;
  starts_at: string;
  contact_id: string | null;
  event_type_id: string | null;
  title: string | null;
}

export interface PessoaDoGrupo {
  user_id: string;
  nome: string | null;
  whatsapp_e164: string | null;
}

export interface AvisoAoAtendenteDb
  extends Pick<
    AvisoDeAgendamentoDb,
    | "carregaCanal"
    | "atualizaEntrega"
    | "destinoEhDaPropriaOrganizacao"
    | "contatoAnonimizado"
    | "nomeDoContato"
    | "nomeDoServico"
    | "fusoDaOrganizacao"
  > {
  carregaConfigDoAtendente(orgId: string): Promise<ConfigDoAvisoAoAtendente | null>;
  carregaAgendamento(orgId: string, appointmentId: string): Promise<AgendamentoDoAvisoAoAtendente | null>;
  /** O grupo do qual ESTE agendamento é a principal; `null` para linha extra ou individual. */
  grupoDaPrincipal(orgId: string, appointmentId: string): Promise<{ id: string } | null>;
  /** As pessoas da equipe do grupo, só as ainda membros ativos da organização. */
  pessoasDoGrupo(orgId: string, groupId: string): Promise<PessoaDoGrupo[]>;
  /** Os contatos de TODAS as linhas do grupo (a principal primeiro). */
  contatosDoGrupo(orgId: string, groupId: string): Promise<string[]>;
  reivindica(entrada: {
    organizationId: string;
    eventId: string;
    appointmentId: string;
    evento: EventoDoAvisoDeAgendamento;
    destino: string;
    channelSessionId: string;
  }): Promise<{ criada: boolean; entrega: EntregaDeAgendamento | null }>;
  /** Algum aviso ao atendente deste agendamento já saiu para este número. */
  houveAvisoAoAtendente(orgId: string, appointmentId: string, destino: string): Promise<boolean>;
}

export type AvisoAoAtendenteDeps = Pick<AvisoDeAgendamentoDeps, "transporte" | "pacing" | "clock" | "origemDoDreno" | "audita"> & {
  db: AvisoAoAtendenteDb;
};

export type MotivoDoPulo = "sem_telefone" | "desligado" | "sem_conexao";

export interface DesfechoDoAvisoAoAtendente extends DesfechoDoAvisoDeAgendamento {
  enviados: number;
  pulados: { user_id: string; motivo: MotivoDoPulo }[];
}

const textoOuNulo = (v: unknown): string | null => (typeof v === "string" && v.trim().length > 0 ? v : null);

function fim(
  status: DesfechoDoAvisoDeAgendamento["status"],
  detail: string,
  extra: Partial<DesfechoDoAvisoAoAtendente> = {},
): DesfechoDoAvisoAoAtendente {
  return { status, detail, enviados: 0, pulados: [], ...extra };
}

function ehEvento(tipo: string): tipo is EventoDoAvisoDeAgendamento {
  return (EVENTOS_DO_AVISO_DE_AGENDAMENTO as readonly string[]).includes(tipo);
}

function idadeDoEvento(row: EventRow, agora: Date): number | null {
  if (!row.created_at) return null;
  const emitido = Date.parse(row.created_at);
  return Number.isNaN(emitido) ? null : agora.getTime() - emitido;
}

/** Aplica UMA linha de `appointment.created/.rescheduled/.cancelled`. */
export async function aplicaAvisoAoAtendente(
  deps: AvisoAoAtendenteDeps,
  row: EventRow,
): Promise<DesfechoDoAvisoAoAtendente> {
  if (!ehEvento(row.event_type)) return fim("skipped", "evento_ignorado");
  const evento = row.event_type;
  const acao = ACAO_DO_EVENTO[evento];
  const agora = deps.clock();
  const orgId = row.organization_id;
  const appointmentId = textoOuNulo(row.payload.appointment_id) ?? textoOuNulo(row.entity_id);
  if (!appointmentId) return fim("skipped", "payload_incompleto");

  if (deps.origemDoDreno() === "request") {
    return fim("retry", "adiado: dreno dentro do webhook", {
      retry_at: new Date(agora.getTime() + ADIAMENTO_DO_DRENO_EM_REQUEST_MS).toISOString(),
    });
  }

  // ── 1. Configuração: o caminho de quem nunca ligou ───────────────────────
  const cfg = await deps.db.carregaConfigDoAtendente(orgId);
  if (!cfg || !cfg.ligado) return fim("skipped", "desligado");
  if (!cfg.channel_session_id) return fim("skipped", "sem_conexao");
  const channelSessionId = cfg.channel_session_id;

  // Sem `created_at` não há como limitar as esperas abaixo (grupo, madrugada,
  // anti-ban): o evento é tratado como velho. Com ele, toda espera termina no teto.
  const idade = idadeDoEvento(row, agora);
  if (idade === null || idade > IDADE_MAXIMA_DO_EVENTO_DO_ATENDENTE_MS) return fim("skipped", "evento_velho");

  // ── 2. Só a linha PRINCIPAL de um grupo ──────────────────────────────────
  const grupo = await deps.db.grupoDaPrincipal(orgId, appointmentId);
  if (!grupo) {
    // `created` chega antes do grupo existir (ver o cabeçalho): espera um pouco.
    if (evento === "appointment.created" && idade < ESPERA_PELO_GRUPO_MS) {
      return fim("retry", "esperando o grupo", {
        retry_at: new Date(agora.getTime() + INTERVALO_DE_ESPERA_PELO_GRUPO_MS).toISOString(),
      });
    }
    return fim("skipped", "nao_e_principal_de_grupo");
  }

  // ── 3. Madrugada: adia para as 7h, sem reivindicar nada ──────────────────
  const fuso = await deps.db.fusoDaOrganizacao(orgId);
  if (ehMadrugada(partesNoFuso(agora, fuso).hora)) {
    return fim("retry", "madrugada: adiado para as 7h", { retry_at: proximaHoraDoAviso(agora, fuso).toISOString() });
  }

  const agendamento = await deps.db.carregaAgendamento(orgId, appointmentId);
  if (!agendamento) return fim("skipped", "agendamento_inexistente");
  if (evento !== "appointment.cancelled" && !["pending", "confirmed"].includes(agendamento.status)) {
    return fim("skipped", `agendamento_${agendamento.status}`);
  }

  // ── 4. Quem recebe ───────────────────────────────────────────────────────
  const pessoas = await deps.db.pessoasDoGrupo(orgId, grupo.id);
  const pulados: DesfechoDoAvisoAoAtendente["pulados"] = [];
  const comTelefone: Array<PessoaDoGrupo & { whatsapp_e164: string }> = [];
  for (const p of pessoas) {
    if (p.whatsapp_e164) comTelefone.push({ ...p, whatsapp_e164: p.whatsapp_e164 });
    else pulados.push({ user_id: p.user_id, motivo: "sem_telefone" });
  }
  if (comTelefone.length === 0) return fim("skipped", "ninguem_com_telefone", { pulados });

  // O titular pediu para ser esquecido: nada sai com o nome dele.
  if (agendamento.contact_id && (await deps.db.contatoAnonimizado(orgId, agendamento.contact_id))) {
    return fim("skipped", "titular_anonimizado", { pulados });
  }

  const [cliente, servico, contatos] = await Promise.all([
    agendamento.contact_id ? deps.db.nomeDoContato(orgId, agendamento.contact_id) : Promise.resolve(null),
    agendamento.event_type_id ? deps.db.nomeDoServico(orgId, agendamento.event_type_id) : Promise.resolve(null),
    deps.db.contatosDoGrupo(orgId, grupo.id),
  ]);
  const { data, hora } = dataEHora(new Date(agendamento.starts_at), fuso);

  // ── 5. Um envio por pessoa, cada um com a sua entrega ────────────────────
  let enviados = 0;
  const desfechos: DesfechoDoAvisoDeAgendamento[] = [];
  for (const pessoa of comTelefone) {
    const destino = pessoa.whatsapp_e164;
    if (evento === "appointment.cancelled" && !(await deps.db.houveAvisoAoAtendente(orgId, appointmentId, destino))) {
      // Ninguém avisou esta pessoa da reunião: avisar o cancelamento é ruído.
      desfechos.push({ status: "ok", detail: "nada_a_avisar" });
      continue;
    }
    const { criada, entrega } = await deps.db.reivindica({
      organizationId: orgId,
      eventId: row.id,
      appointmentId,
      evento,
      destino,
      channelSessionId,
    });
    if (!entrega) {
      // 23505 sem linha própria: colidiu com outra chave (estado transitório do
      // índice durante uma atualização). Outra rodada, nunca perder o aviso.
      desfechos.push({
        status: "retry",
        detail: "reivindicacao_sem_linha",
        retry_at: new Date(agora.getTime() + ADIAMENTO_DO_CANAL_MS).toISOString(),
      });
      continue;
    }
    if (!criada) {
      if (entrega.status !== "pendente") {
        desfechos.push({ status: "skipped", detail: `ja_resolvido:${entrega.status}` });
        continue;
      }
      if (entrega.tentativas >= TETO_ABSOLUTO_DE_TENTATIVAS) {
        desfechos.push(
          await condenaCom(deps, orgId, entrega, "indeterminado", agora, "falhou", ACOES_DE_AUDITORIA.falhou),
        );
        continue;
      }
      const desdeOToque = agora.getTime() - Date.parse(entrega.updated_at);
      if (desdeOToque >= 0 && desdeOToque < JANELA_DE_REIVINDICACAO_MS) {
        desfechos.push({
          status: "retry",
          detail: "outra rodada está enviando",
          retry_at: new Date(agora.getTime() + JANELA_DE_REIVINDICACAO_MS).toISOString(),
        });
        continue;
      }
    }
    const body = renderizarAvisoAoAtendente(cfg.template, {
      atendente: pessoa.nome ?? "",
      cliente: cliente ?? "",
      participantes: contatos.join(", "),
      servico: servico ?? agendamento.title ?? "",
      data,
      hora,
      acao,
    });
    const d = await entregaDoAviso(deps, {
      orgId,
      channelSessionId,
      destino,
      entrega,
      agora,
      body,
      acoes: ACOES_DE_AUDITORIA,
    });
    if (d.status === "ok") enviados += 1;
    desfechos.push(d);
  }

  const detail = `enviados=${enviados} pulados=${pulados.length} | ${desfechos.map((d) => d.detail).join(" | ")}`;
  const quandos = desfechos.flatMap((d) => (d.retry_at ? [Date.parse(d.retry_at)] : []));
  if (quandos.length > 0) {
    return fim("retry", detail, { retry_at: new Date(Math.min(...quandos)).toISOString(), enviados, pulados });
  }
  return fim(desfechos.some((d) => d.status === "ok") ? "ok" : "skipped", detail, { enviados, pulados });
}

// ---------------------------------------------------------------------------
// Adapter de produção. ⚠️ Service role: TODA consulta filtra `organization_id`
// à mão, e a organização vem da linha do `event_log` (fonte confiável).
// ---------------------------------------------------------------------------

const COLUNAS_DA_ENTREGA =
  "id, organization_id, appointment_id, evento, alvo, destino, status, tentativas, created_at, updated_at";

export function createSupabaseAvisoAoAtendenteDb(
  admin: SupabaseClient,
  doAgendamento: AvisoDeAgendamentoDb,
): AvisoAoAtendenteDb {
  return {
    carregaCanal: doAgendamento.carregaCanal,
    atualizaEntrega: doAgendamento.atualizaEntrega,
    destinoEhDaPropriaOrganizacao: doAgendamento.destinoEhDaPropriaOrganizacao,
    contatoAnonimizado: doAgendamento.contatoAnonimizado,
    nomeDoContato: doAgendamento.nomeDoContato,
    nomeDoServico: doAgendamento.nomeDoServico,
    fusoDaOrganizacao: doAgendamento.fusoDaOrganizacao,

    async carregaConfigDoAtendente(orgId) {
      const { data, error } = await admin
        .from("config_aviso_de_agendamento")
        .select("atendente_enabled, atendente_template")
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const linha = data as { atendente_enabled: boolean; atendente_template: string | null } | null;
      if (!linha) return null;
      // A conexão é a do aviso de agendamento EM VIGOR — a mesma resolução do envio ao dono.
      const cfg = await doAgendamento.carregaConfig(orgId);
      return {
        ligado: Boolean(linha.atendente_enabled),
        template: linha.atendente_template,
        channel_session_id: cfg?.channel_session_id ?? null,
      };
    },

    async carregaAgendamento(orgId, appointmentId) {
      const { data, error } = await admin
        .from("calendar_appointments")
        .select("id, status, starts_at, contact_id, event_type_id, title")
        .eq("organization_id", orgId)
        .eq("id", appointmentId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as AgendamentoDoAvisoAoAtendente | null) ?? null;
    },

    async grupoDaPrincipal(orgId, appointmentId) {
      const { data, error } = await admin
        .from("calendar_meeting_groups")
        .select("id")
        .eq("organization_id", orgId)
        .eq("primary_appointment_id", appointmentId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as { id: string } | null) ?? null;
    },

    async pessoasDoGrupo(orgId, groupId) {
      const { data, error } = await admin
        .from("calendar_meeting_group_users")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("group_id", groupId);
      if (error) throw new Error(error.message);
      const ids = ((data ?? []) as { user_id: string }[]).map((r) => r.user_id);
      if (ids.length === 0) return [];
      const { data: membros, error: erroMembros } = await admin
        .from("user_organizations")
        .select("user_id, whatsapp_e164")
        .eq("organization_id", orgId)
        .is("revoked_at", null)
        .in("user_id", ids);
      if (erroMembros) throw new Error(erroMembros.message);
      return await Promise.all(
        ((membros ?? []) as { user_id: string; whatsapp_e164: string | null }[]).map(async (m) => ({
          user_id: m.user_id,
          whatsapp_e164: m.whatsapp_e164,
          nome: await doAgendamento.nomeDoProfissional(orgId, m.user_id).catch(() => null),
        })),
      );
    },

    async contatosDoGrupo(orgId, groupId) {
      const { data, error } = await admin
        .from("calendar_appointments")
        .select("contact_id, google_publish_disabled")
        .eq("organization_id", orgId)
        .eq("meeting_group_id", groupId)
        .order("google_publish_disabled", { ascending: true })
        .limit(25);
      if (error) throw new Error(error.message);
      const ids = [
        ...new Set(
          ((data ?? []) as { contact_id: string | null }[]).map((r) => r.contact_id).filter((v): v is string => !!v),
        ),
      ];
      const nomes = await Promise.all(ids.map((id) => doAgendamento.nomeDoContato(orgId, id).catch(() => null)));
      return nomes.filter((n): n is string => !!n);
    },

    async reivindica({ organizationId, eventId, appointmentId, evento, destino, channelSessionId }) {
      const { data, error } = await admin
        .from("entregas_de_aviso_de_agendamento")
        .insert({
          organization_id: organizationId,
          tipo: "atendente",
          event_id: eventId,
          appointment_id: appointmentId,
          evento,
          alvo: "numero",
          destino,
          channel_session_id: channelSessionId,
          status: "pendente",
        })
        .select(COLUNAS_DA_ENTREGA)
        .maybeSingle();
      if (!error) return { criada: true, entrega: (data as EntregaDeAgendamento | null) ?? null };
      if (error.code !== "23505") throw new Error(error.message);
      const relida = await admin
        .from("entregas_de_aviso_de_agendamento")
        .select(COLUNAS_DA_ENTREGA)
        .eq("organization_id", organizationId)
        .eq("tipo", "atendente")
        .eq("event_id", eventId)
        .eq("destino", destino)
        .maybeSingle();
      if (relida.error) throw new Error(relida.error.message);
      return { criada: false, entrega: (relida.data as EntregaDeAgendamento | null) ?? null };
    },

    async houveAvisoAoAtendente(orgId, appointmentId, destino) {
      const { data, error } = await admin
        .from("entregas_de_aviso_de_agendamento")
        .select("id")
        .eq("organization_id", orgId)
        .eq("tipo", "atendente")
        .eq("appointment_id", appointmentId)
        .eq("destino", destino)
        .eq("status", "enviado")
        .limit(1);
      if (error) throw new Error(error.message);
      return (data ?? []).length > 0;
    },
  };
}
