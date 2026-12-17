/**
 * LEAD SEM RESPOSTA — os efeitos. A regra pura mora em `./lead-sem-resposta.ts`.
 *
 * Para cada conversa vencida de uma organização com o bloco ligado:
 *
 *  1. **Reivindica** a espera com update condicional em
 *     `conversations.metadata.lead_sem_resposta` (a marca precisa estar como foi
 *     lida — mesma âncora, sem reivindicação em curso). Duas rodadas, ou a mesma
 *     conversa duas vezes na rodada, nunca enviam dois alertas.
 *  2. **Alerta** o responsável no WhatsApp dele (`user_organizations.whatsapp_e164`)
 *     pela conexão do aviso de agendamento, com o MESMO transporte e o MESMO ritmo
 *     do aviso ao atendente (`criarTransporteDoAviso` + `criarPacingDoCanal`).
 *     Fora da janela do canal ou barrado pelo ritmo: não envia e a marca é
 *     liberada — a próxima rodada tenta. Falha de envio conta tentativa.
 *  3. **Resposta única** (opção ligada): com agente publicado no número da
 *     conversa, enfileira um `inbound_turn` com `resposta_unica_de_cobertura`.
 *     O `inbound_message_id` é a inbound MAIS NOVA (não a âncora): é a ela que o
 *     turno responde, e `ultimaInboundJaRespondida` mede justamente a inbound
 *     mais nova da conversa — como a espera só existe quando a última mensagem é
 *     do lead e ninguém respondeu depois, nenhum turno a viu e enviou, então o
 *     turno de cobertura não é calado por ela.
 *  4. Atividade no lead e motivo do último não-envio em
 *     `settings.routing.lead_sem_resposta_ultimo_motivo` (lido pela tela).
 *
 * ⚠️ Read-modify-write: `reivindica`, `grava` e `registraMotivo` leem o jsonb
 * inteiro (`conversations.metadata`, `organizations.settings`) e o regravam.
 * Escrita concorrente em OUTRA chave entre a leitura e o update pode se perder
 * (janela de milissegundos). Um `jsonb_set` atômico pediria função SQL, e esta
 * entrega não pode ter migration; a marca em si é protegida pelo filtro
 * condicional e pela releitura depois da reivindicação.
 *
 * `registraMotivo` não audita: é diagnóstico exibido na tela (o último motivo
 * de não-envio), regravado só quando muda, não uma decisão de ninguém — e a
 * rodada que teve efeito já audita `routing.lead_sem_resposta`.
 *
 * ⚠️ Service role: TODA consulta filtra `organization_id` à mão; a organização
 * vem da varredura do cron, nunca de input externo. Nada de telefone em log.
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { ehOperante } from "@/lib/organizacao/operante";
import { routingConfigSchema } from "@/lib/schemas/routing";

import {
  avaliarEspera,
  MAX_TENTATIVAS_ESPERA,
  renderAlerta,
  type MarcaDaEspera,
  type MensagemDaEspera,
} from "./lead-sem-resposta";

/** A marca como é gravada: com a reivindicação da rodada que está agindo. */
export type MarcaGravada = MarcaDaEspera & { reivindicado_em?: string };

export type MotivoDoNaoEnvio = "sem_numero_do_atendente" | "sem_conexao_de_aviso" | "sem_agente_publicado";

/** Reivindicação mais velha que isto é de rodada que morreu no meio: vale tomar. */
export const REIVINDICACAO_EXPIRA_MS = 10 * 60 * 1000;

const SCAN_LIMIT = 300;
const MENSAGENS_LIDAS = 50;
const STATUS_ATIVOS = ["open", "pending", "claimed", "ai_handling"];
const ATOR_DO_CRON = { type: "webhook_source", id: "cron:lead-sem-resposta" } as const;

export interface ConfigDoLeadSemResposta {
  ligado: boolean;
  minutos: number;
  template: string | null;
  iaResponde: boolean;
}

export interface ConversaCandidata {
  id: string;
  contact_id: string;
  channel_session_id: string;
  status: string;
  is_group: boolean;
  contato_bloqueado: boolean;
  nome_do_cliente: string | null;
  responsavel_user_id: string | null;
  marca: MarcaGravada | null;
}

export interface PayloadDaResposta {
  conversation_id: string;
  contact_id: string;
  channel_session_id: string;
  inbound_message_id: string;
}

export interface LeadSemRespostaDb {
  configDaOrg(orgId: string): Promise<ConfigDoLeadSemResposta | null>;
  conversasCandidatas(orgId: string): Promise<ConversaCandidata[]>;
  mensagens(orgId: string, conversationId: string): Promise<MensagemDaEspera[]>;
  /** A marca real agora (releitura depois da reivindicação). */
  marca(orgId: string, conversationId: string): Promise<MarcaGravada | null>;
  /** Update condicional: só grava se a marca ainda é `esperada`. */
  reivindica(orgId: string, conversationId: string, esperada: MarcaGravada | null, nova: MarcaGravada): Promise<boolean>;
  /** Grava o desfecho — só se a reivindicação ainda é a desta rodada. */
  grava(orgId: string, conversationId: string, reivindicadoEm: string, nova: MarcaGravada): Promise<void>;
  numeroDoAtendente(orgId: string, userId: string): Promise<string | null>;
  nomeDoAtendente(orgId: string, userId: string): Promise<string | null>;
  conexaoDoAviso(orgId: string): Promise<string | null>;
  janelaAberta(orgId: string, channelSessionId: string, agora: Date): Promise<boolean>;
  temAgentePublicado(orgId: string, channelSessionId: string): Promise<boolean>;
  registraMotivo(orgId: string, motivo: MotivoDoNaoEnvio): Promise<void>;
  atividade(
    orgId: string,
    contactId: string,
    conversationId: string,
    reason: string,
    payload: Record<string, unknown>,
  ): Promise<void>;
}

export interface LeadSemRespostaDeps {
  db: LeadSemRespostaDb;
  /** `enviado`; `adiado` = ritmo do canal barrou agora; `falhou` = conta tentativa. */
  enviaAlerta(orgId: string, channelSessionId: string, destino: string, body: string): Promise<"enviado" | "adiado" | "falhou">;
  enfileiraResposta(orgId: string, payload: PayloadDaResposta): Promise<void>;
  urlPublica: string;
}

export interface ResultadoDoLeadSemResposta {
  alertas: number;
  respostas: number;
  adiados: number;
}

function reivindicacaoEmCurso(marca: MarcaGravada | null, agora: Date): boolean {
  if (!marca?.reivindicado_em) return false;
  const t = Date.parse(marca.reivindicado_em);
  return Number.isFinite(t) && agora.getTime() - t < REIVINDICACAO_EXPIRA_MS;
}

export async function processarLeadSemResposta(
  admin: SupabaseClient,
  entrada: { orgId: string; agora: Date },
  depsInjetadas?: LeadSemRespostaDeps,
): Promise<ResultadoDoLeadSemResposta> {
  const { orgId, agora } = entrada;
  const deps = depsInjetadas ?? (await criarDepsDoLeadSemResposta(admin));
  const { db } = deps;
  const resultado: ResultadoDoLeadSemResposta = { alertas: 0, respostas: 0, adiados: 0 };

  const cfg = await db.configDaOrg(orgId);
  if (!cfg || !cfg.ligado) return resultado;

  for (const conversa of await db.conversasCandidatas(orgId)) {
    const mensagens = await db.mensagens(orgId, conversa.id);
    const avaliar = (marca: MarcaGravada | null) =>
      avaliarEspera({
        conversa: {
          status: conversa.status,
          is_group: conversa.is_group,
          archived: conversa.status === "archived",
          contato_bloqueado: conversa.contato_bloqueado,
          responsavel_user_id: conversa.responsavel_user_id,
          marca,
        },
        mensagens,
        agora,
        prazoMin: cfg.minutos,
      });
    const aval = avaliar(conversa.marca);
    if (aval.tipo !== "vencida") continue;
    const querResposta = cfg.iaResponde && aval.precisaResposta;
    if (!aval.precisaAlerta && !querResposta) continue;
    if (reivindicacaoEmCurso(conversa.marca, agora)) continue;

    // ── 1. Reivindica ──────────────────────────────────────────────────────
    const anterior = conversa.marca;
    const base: MarcaGravada =
      anterior && anterior.mensagem_id === aval.ancoraId ? { ...anterior } : { mensagem_id: aval.ancoraId };
    delete base.reivindicado_em;
    const reivindicadoEm = agora.toISOString();
    if (!(await db.reivindica(orgId, conversa.id, anterior, { ...base, reivindicado_em: reivindicadoEm }))) continue;

    // A cópia da varredura pode ser velha: outra rodada pode ter enviado e
    // liberado a marca entre a leitura e a reivindicação. Relê a marca real
    // (já com a nossa reivindicação) e decide de novo sobre ELA.
    const relida = await db.marca(orgId, conversa.id);
    if (!relida || relida.reivindicado_em !== reivindicadoEm) continue;
    const real: MarcaGravada = { ...relida };
    delete real.reivindicado_em;
    const reaval = avaliar(real);
    const final: MarcaGravada = reaval.tipo === "vencida" && real.mensagem_id === reaval.ancoraId ? real : base;
    const precisaAlerta = reaval.tipo === "vencida" && reaval.precisaAlerta;
    const precisaDaResposta = reaval.tipo === "vencida" && cfg.iaResponde && reaval.precisaResposta;
    if (!precisaAlerta && !precisaDaResposta) {
      await db.grava(orgId, conversa.id, reivindicadoEm, final);
      continue;
    }

    const responsavel = conversa.responsavel_user_id!;
    const nomeDoAtendente = (await db.nomeDoAtendente(orgId, responsavel).catch(() => null)) ?? "";

    try {
      // ── 2. Alerta ────────────────────────────────────────────────────────
      if (precisaAlerta) {
        const numero = await db.numeroDoAtendente(orgId, responsavel);
        const conexao = numero ? await db.conexaoDoAviso(orgId) : null;
        if (!numero) {
          await db.registraMotivo(orgId, "sem_numero_do_atendente");
          final.tentativas_alerta = MAX_TENTATIVAS_ESPERA;
        } else if (!conexao) {
          await db.registraMotivo(orgId, "sem_conexao_de_aviso");
          final.tentativas_alerta = MAX_TENTATIVAS_ESPERA;
        } else if (!(await db.janelaAberta(orgId, conexao, agora))) {
          resultado.adiados++;
        } else {
          const ancora = mensagens.find((m) => m.id === aval.ancoraId);
          const minutos = ancora
            ? Math.max(0, Math.floor((agora.getTime() - Date.parse(ancora.criada_em)) / 60_000))
            : cfg.minutos;
          const body = renderAlerta(cfg.template, {
            atendente: nomeDoAtendente,
            cliente: conversa.nome_do_cliente ?? "",
            minutos,
            link: `${deps.urlPublica.replace(/\/+$/, "")}/app/inbox?id=${conversa.id}`,
          });
          const desfecho = await deps.enviaAlerta(orgId, conexao, numero, body);
          if (desfecho === "enviado") {
            final.alertado_em = agora.toISOString();
            resultado.alertas++;
            await db.atividade(
              orgId,
              conversa.contact_id,
              conversa.id,
              `Alerta de lead sem resposta enviado a ${nomeDoAtendente || "o responsável"}`,
              { conversation_id: conversa.id, lead_sem_resposta: "alerta", minutos },
            );
          } else if (desfecho === "adiado") {
            resultado.adiados++;
          } else {
            final.tentativas_alerta = (final.tentativas_alerta ?? 0) + 1;
          }
        }
      }

      // ── 3. Resposta única da IA ──────────────────────────────────────────
      if (precisaDaResposta) {
        if (!(await db.janelaAberta(orgId, conversa.channel_session_id, agora))) {
          // Fora da janela do canal da conversa: nem marca nem tentativa — a
          // próxima rodada tenta quando a janela abrir.
          resultado.adiados++;
        } else if (!(await db.temAgentePublicado(orgId, conversa.channel_session_id))) {
          await db.registraMotivo(orgId, "sem_agente_publicado");
          final.tentativas_resposta = MAX_TENTATIVAS_ESPERA;
        } else {
          const maisNova = [...mensagens]
            .filter((m) => m.direcao === "in")
            .sort((a, b) => Date.parse(b.criada_em) - Date.parse(a.criada_em))[0];
          try {
            await deps.enfileiraResposta(orgId, {
              conversation_id: conversa.id,
              contact_id: conversa.contact_id,
              channel_session_id: conversa.channel_session_id,
              inbound_message_id: maisNova?.id ?? aval.ancoraId,
            });
            // Marca de SOLICITAÇÃO (garante pedido único); o envio é do turno.
            final.ia_respondeu_em = agora.toISOString();
            resultado.respostas++;
            await db.atividade(
              orgId,
              conversa.contact_id,
              conversa.id,
              `Resposta da IA solicitada enquanto aguardava ${nomeDoAtendente || "o responsável"}`,
              { conversation_id: conversa.id, lead_sem_resposta: "resposta_ia" },
            );
          } catch (err) {
            final.tentativas_resposta = (final.tentativas_resposta ?? 0) + 1;
            logger.warn("[lead-sem-resposta] turno de cobertura não enfileirado", {
              organization_id: orgId,
              conversation_id: conversa.id,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }
    } finally {
      // Sempre libera a reivindicação — com ou sem efeito.
      await db.grava(orgId, conversa.id, reivindicadoEm, final);
    }
  }

  return resultado;
}

// ---------------------------------------------------------------------------
// Varredura das organizações
// ---------------------------------------------------------------------------

/** Organizações operantes com o bloco ligado. */
export async function orgsComLeadSemResposta(admin: SupabaseClient): Promise<string[]> {
  const { data, error } = await admin
    .from("organizations")
    .select("id, status, settings")
    .eq("settings->routing->>lead_sem_resposta_enabled", "true");
  if (error) throw new Error(`organizations: ${error.message}`);
  const ids: string[] = [];
  for (const row of (data ?? []) as Array<{ id: string; status: string | null; settings: unknown }>) {
    if (!ehOperante(row.status)) continue;
    if (lerConfig(row.settings)?.ligado) ids.push(row.id);
  }
  return ids;
}

function lerConfig(settings: unknown): ConfigDoLeadSemResposta | null {
  const routing = (settings as { routing?: unknown } | null)?.routing ?? {};
  const parsed = routingConfigSchema.safeParse(routing);
  if (!parsed.success) return null;
  return {
    ligado: parsed.data.lead_sem_resposta_enabled,
    minutos: parsed.data.lead_sem_resposta_minutes,
    template: parsed.data.lead_sem_resposta_template,
    iaResponde: parsed.data.lead_sem_resposta_ia_responde,
  };
}

// ---------------------------------------------------------------------------
// Adapter de produção
// ---------------------------------------------------------------------------

async function criarDepsDoLeadSemResposta(admin: SupabaseClient): Promise<LeadSemRespostaDeps> {
  const [{ env }, { createSupabaseAvisoDb }, { criarTransporteDoAviso }, { criarPacingDoCanal }, agenda] =
    await Promise.all([
      import("@/lib/env"),
      import("@/lib/escalacao/aviso-ao-suporte"),
      import("@/lib/escalacao/aviso-ao-suporte.handler"),
      import("@/lib/agent-engine/pacing/ledger-supabase"),
      import("@/lib/agenda/aviso-de-agendamento"),
    ]);
  const doCaso = createSupabaseAvisoDb(admin);
  const doAgendamento = agenda.createSupabaseAvisoDeAgendamentoDb(admin, doCaso);
  const transporte = await criarTransporteDoAviso(admin);
  const pacing = await criarPacingDoCanal(admin);

  return {
    db: createSupabaseLeadSemRespostaDb(admin, {
      conexaoDoAviso: async (orgId) => (await doAgendamento.carregaConfig(orgId))?.channel_session_id ?? null,
      nomeDoAtendente: (orgId, userId) => doAgendamento.nomeDoProfissional(orgId, userId),
    }),
    urlPublica: env.NEXT_PUBLIC_APP_URL,
    // O caminho de envio do aviso ao atendente: canal, transporte, ritmo e a
    // recusa de mandar para número da própria organização.
    async enviaAlerta(orgId, channelSessionId, destino, body) {
      const canal = await doCaso.carregaCanal(orgId, channelSessionId);
      if (!canal || canal.archived_at || canal.desativado || !canal.aceitaMensagemLivre) return "falhou";
      if (canal.status !== "WORKING") return "falhou";
      if (!(await transporte.configurado(orgId, canal))) return "falhou";
      const decisao = await pacing.decide(orgId, channelSessionId, new Date());
      if (!decisao.liberado) return "adiado";
      if (await doCaso.destinoEhDaPropriaOrganizacao(orgId, destino)) return "falhou";
      const to = await transporte.resolveDestino(orgId, canal, destino);
      if (!to) return "falhou";
      try {
        await transporte.envia(orgId, canal, to, body);
      } catch (err) {
        logger.warn("[lead-sem-resposta] alerta recusado pelo transporte", {
          organization_id: orgId,
          causa: err instanceof Error ? err.name : "erro",
        });
        return "falhou";
      }
      await pacing.registraEnvio(orgId, channelSessionId, new Date()).catch(() => undefined);
      return "enviado";
    },
    async enfileiraResposta(orgId, payload) {
      const [{ getRequestPool }, { enqueueJob }] = await Promise.all([
        import("@/lib/agent-engine/db/request-pool"),
        import("@/lib/agent-engine/queue/queue"),
      ]);
      await enqueueJob(getRequestPool(), orgId, {
        kind: "inbound_turn",
        leadId: payload.contact_id,
        payload: {
          ...payload,
          // O schema do turno exige um ponteiro de evento; não há evento do CRM
          // por trás deste turno, então é um id próprio (sem dedup por evento —
          // a marca da espera é quem garante "uma vez").
          crm_event_id: randomUUID(),
          resposta_unica_de_cobertura: true,
        },
      });
    },
  };
}

function filtroDaMarca<
  Q extends { is(c: string, v: null): Q; eq(c: string, v: string): Q },
>(q: Q, marca: MarcaGravada | null): Q {
  // `->>` devolve SQL NULL tanto para chave ausente quanto para JSON null, então
  // um `is null` cobre os dois (o código nunca grava JSON null: grava objeto).
  if (!marca) return q.is("metadata->>lead_sem_resposta", null);
  let r = q.eq("metadata->lead_sem_resposta->>mensagem_id", marca.mensagem_id);
  for (const campo of ["alertado_em", "ia_respondeu_em"] as const) {
    const v = marca[campo];
    r = v ? r.eq(`metadata->lead_sem_resposta->>${campo}`, v) : r.is(`metadata->lead_sem_resposta->>${campo}`, null);
  }
  r = marca.reivindicado_em
    ? r.eq("metadata->lead_sem_resposta->>reivindicado_em", marca.reivindicado_em)
    : r.is("metadata->lead_sem_resposta->>reivindicado_em", null);
  return r;
}

export function createSupabaseLeadSemRespostaDb(
  admin: SupabaseClient,
  extra: Pick<LeadSemRespostaDb, "conexaoDoAviso" | "nomeDoAtendente">,
): LeadSemRespostaDb {
  async function metadataAtual(orgId: string, conversationId: string): Promise<Record<string, unknown>> {
    const { data, error } = await admin
      .from("conversations")
      .select("metadata")
      .eq("organization_id", orgId)
      .eq("id", conversationId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const m = (data as { metadata?: unknown } | null)?.metadata;
    return m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
  }

  return {
    ...extra,

    async configDaOrg(orgId) {
      const { data, error } = await admin.from("organizations").select("settings").eq("id", orgId).maybeSingle();
      if (error) throw new Error(error.message);
      return lerConfig((data as { settings?: unknown } | null)?.settings);
    },

    async conversasCandidatas(orgId) {
      const { data, error } = await admin
        .from("conversations")
        .select(
          "id, contact_id, channel_session_id, status, is_group, assigned_to_user_id, metadata, last_inbound_at, last_outbound_at, contacts:contact_id(is_blocked, name, display_name)",
        )
        .eq("organization_id", orgId)
        .in("status", STATUS_ATIVOS)
        .eq("is_group", false)
        .not("assigned_to_user_id", "is", null)
        .not("last_inbound_at", "is", null)
        // Mais recentes primeiro: a âncora (última entrada) não é coluna, então o
        // PostgREST não consegue excluir as esperas já tratadas. Em ordem
        // crescente, as antigas e já resolvidas ocupavam todo o limite.
        .order("last_inbound_at", { ascending: false })
        .limit(SCAN_LIMIT);
      if (error) throw new Error(`conversations: ${error.message}`);
      type Contato = { is_blocked: boolean; name: string | null; display_name: string | null };
      const out: ConversaCandidata[] = [];
      for (const r of (data ?? []) as unknown as Array<{
        id: string;
        contact_id: string;
        channel_session_id: string;
        status: string;
        is_group: boolean;
        assigned_to_user_id: string | null;
        metadata: unknown;
        last_inbound_at: string | null;
        last_outbound_at: string | null;
        contacts: Contato | Contato[] | null;
      }>) {
        // Atalho barato: última saída depois da última entrada → não há espera.
        if (r.last_outbound_at && r.last_inbound_at && r.last_outbound_at > r.last_inbound_at) continue;
        const c = Array.isArray(r.contacts) ? (r.contacts[0] ?? null) : r.contacts;
        if (c?.is_blocked) continue;
        const meta = (r.metadata ?? {}) as { lead_sem_resposta?: MarcaGravada | null };
        out.push({
          id: r.id,
          contact_id: r.contact_id,
          channel_session_id: r.channel_session_id,
          status: r.status,
          is_group: r.is_group,
          contato_bloqueado: c?.is_blocked === true,
          nome_do_cliente: c?.display_name ?? c?.name ?? null,
          responsavel_user_id: r.assigned_to_user_id,
          marca: meta.lead_sem_resposta ?? null,
        });
      }
      return out;
    },

    async mensagens(orgId, conversationId) {
      const { data, error } = await admin
        .from("messages")
        .select("id, direction, created_at")
        .eq("organization_id", orgId)
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(MENSAGENS_LIDAS);
      if (error) throw new Error(`messages: ${error.message}`);
      return ((data ?? []) as Array<{ id: string; direction: string; created_at: string }>).map((m) => ({
        id: m.id,
        direcao: m.direction === "inbound" ? ("in" as const) : ("out" as const),
        criada_em: m.created_at,
      }));
    },

    async marca(orgId, conversationId) {
      const m = (await metadataAtual(orgId, conversationId)).lead_sem_resposta;
      return m && typeof m === "object" ? (m as MarcaGravada) : null;
    },

    async reivindica(orgId, conversationId, esperada, nova) {
      const atual = await metadataAtual(orgId, conversationId);
      const marcaFresca = atual.lead_sem_resposta as MarcaGravada | null | undefined;
      // Mesma âncora: a reivindicação só ACRESCENTA o carimbo à marca real —
      // nunca reescreve `alertado_em`/`ia_respondeu_em` a partir de cópia velha.
      const lead_sem_resposta =
        marcaFresca && typeof marcaFresca === "object" && marcaFresca.mensagem_id === nova.mensagem_id
          ? { ...marcaFresca, reivindicado_em: nova.reivindicado_em }
          : nova;
      const metadata = { ...atual, lead_sem_resposta };
      const q = admin.from("conversations").update({ metadata }).eq("organization_id", orgId).eq("id", conversationId);
      const { data, error } = await filtroDaMarca(q, esperada).select("id");
      if (error) throw new Error(error.message);
      return (data ?? []).length === 1;
    },

    async grava(orgId, conversationId, reivindicadoEm, nova) {
      const metadata = { ...(await metadataAtual(orgId, conversationId)), lead_sem_resposta: nova };
      const { error } = await admin
        .from("conversations")
        .update({ metadata })
        .eq("organization_id", orgId)
        .eq("id", conversationId)
        .eq("metadata->lead_sem_resposta->>reivindicado_em", reivindicadoEm);
      if (error) throw new Error(error.message);
    },

    async numeroDoAtendente(orgId, userId) {
      const { data, error } = await admin
        .from("user_organizations")
        .select("whatsapp_e164")
        .eq("organization_id", orgId)
        .eq("user_id", userId)
        .is("revoked_at", null)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const n = (data as { whatsapp_e164?: string | null } | null)?.whatsapp_e164;
      return typeof n === "string" && n.trim() ? n : null;
    },

    async janelaAberta(orgId, channelSessionId, agora) {
      const [{ knobsDoCanal }, { janelaDeEnvioAberta }] = await Promise.all([
        import("@/lib/automation/janela-do-canal"),
        import("@/lib/agent-engine/pacing/engine"),
      ]);
      return janelaDeEnvioAberta(agora, await knobsDoCanal(admin, orgId, channelSessionId));
    },

    async temAgentePublicado(orgId, channelSessionId) {
      const { data, error } = await admin
        .from("ai_agents")
        .select("id, ai_agent_versions!ai_agents_published_version_id_fkey(channel_session_id, status)")
        .eq("organization_id", orgId)
        .is("archived_at", null)
        .is("paused_at", null)
        .not("published_version_id", "is", null);
      if (error) throw new Error(`ai_agents: ${error.message}`);
      type Versao = { channel_session_id: string | null; status: string };
      for (const a of (data ?? []) as unknown as Array<{ ai_agent_versions: Versao | Versao[] | null }>) {
        const v = Array.isArray(a.ai_agent_versions) ? (a.ai_agent_versions[0] ?? null) : a.ai_agent_versions;
        if (v && v.status === "published" && v.channel_session_id === channelSessionId) return true;
      }
      const { data: roteadores, error: erroRoteadores } = await admin
        .from("ai_routers")
        .select("id")
        .eq("organization_id", orgId)
        .eq("channel_session_id", channelSessionId)
        .eq("is_active", true)
        .limit(1);
      if (erroRoteadores) throw new Error(`ai_routers: ${erroRoteadores.message}`);
      return (roteadores ?? []).length > 0;
    },

    async registraMotivo(orgId, motivo) {
      const { data, error } = await admin.from("organizations").select("settings").eq("id", orgId).maybeSingle();
      if (error) throw new Error(error.message);
      const settings = ((data as { settings?: Record<string, unknown> } | null)?.settings ?? {}) as Record<
        string,
        unknown
      >;
      const routing = (settings.routing ?? {}) as Record<string, unknown>;
      if (routing.lead_sem_resposta_ultimo_motivo === motivo) return;
      const { error: erroUpdate } = await admin
        .from("organizations")
        .update({ settings: { ...settings, routing: { ...routing, lead_sem_resposta_ultimo_motivo: motivo } } })
        .eq("id", orgId);
      if (erroUpdate) throw new Error(erroUpdate.message);
    },

    async atividade(orgId, contactId, conversationId, reason, payload) {
      const { data: leads } = await admin
        .from("crm_leads")
        .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
        .eq("organization_id", orgId)
        .eq("contact_id", contactId);
      const { data: padrao } = await admin
        .from("crm_pipelines")
        .select("id")
        .eq("organization_id", orgId)
        .eq("is_default", true)
        .eq("is_archived", false)
        .limit(1)
        .maybeSingle();
      const alvo = resolveActiveLeadForContact((leads ?? []) as LeadCandidate[], {
        defaultPipelineId: (padrao as { id: string } | null)?.id ?? null,
      });
      if (!alvo.routed) return;
      const r = await emitLeadActivity(admin, {
        organizationId: orgId,
        leadId: alvo.leadId,
        contactId,
        type: "note",
        sourceModule: "escalacao.lead_sem_resposta",
        sourceId: conversationId,
        actor: ATOR_DO_CRON,
        reason,
        payload,
      });
      if (!r.ok) {
        logger.warn("[lead-sem-resposta] atividade não gravada", {
          organization_id: orgId,
          conversation_id: conversationId,
          error: r.error,
        });
      }
    },
  };
}
