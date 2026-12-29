import type pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { campaignConfigSchema, type AgendamentoReceita, type BuscaDaReceita } from "../schema";
import { enfileirarCandidatos, type Campaign, type Candidate } from "../store";
import { TETO_DE_WHATSAPP_POR_RODADA, verificarWhatsappPendentes, type ConsultaWhatsapp } from "../whatsapp";
import { importarLoteReceita, type ClienteReceitaDaBusca } from "./busca";
import { ReceitaApiError } from "./cliente";
import { registrarCreditos } from "./config";

/**
 * A RODADA DA BUSCA NA RECEITA dentro do cron de prospecção. Roda com o lock da
 * organização (o `tickProspecting` o segura) ANTES do envio: importa um lote quando o
 * agendamento deixa, confere WhatsApp, enfileira os novos e encerra a campanha quando a
 * duração acaba ou a base esgota sem fila. Quem envia continua sendo a esteira de sempre.
 */

export const MSG_RECEITA_CHAVE_RECUSADA =
  "Integração com o Sistema Receita recusou a chave. Confira em Configurar integração.";
export const MSG_RECEITA_SEM_ACESSO =
  "Integração com o Sistema Receita negou acesso a essa consulta. Confira em Configurar integração.";
export const MSG_RECEITA_FILTROS_RECUSADOS =
  "O Sistema Receita recusou os filtros desta busca. Revise a busca antes de retomar.";
export const MSG_RECEITA_NAO_CONFIGURADA =
  "Integração com o Sistema Receita não está configurada. Configure em Configurar integração.";

/** Espera mínima depois de uma falha passageira (API fora do ar, limite). */
const ADIAMENTO_MINIMO_MS = 60_000;
/** Teto de tempo da verificação de WhatsApp dentro da rodada (o lock está seguro). */
const PRAZO_DA_VERIFICACAO_MS = 40_000;

/** O estado da busca além do que `BuscaDaReceita` declara: o relógio das rodadas. */
export type BuscaDaReceitaComRelogio = BuscaDaReceita & {
  ultima_importacao_em?: string | null;
  adiada_ate?: string | null;
};

const DIAS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function relogioNoFuso(agora: Date, fuso: string): { dia: number; hora: string } {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: fuso,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(agora);
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? "";
  return { dia: DIAS[p("weekday")] ?? -1, hora: `${p("hour").padStart(2, "0")}:${p("minute")}` };
}

/** Dia marcado e dentro de [hora_inicio, hora_fim) no fuso (sem olhar o intervalo). */
export function janelaAberta(ag: AgendamentoReceita, agora: Date): boolean {
  const { dia, hora } = relogioNoFuso(agora, ag.fuso);
  return ag.dias.includes(dia) && hora >= ag.hora_inicio && hora < ag.hora_fim;
}

/** Janela aberta e passado o intervalo da última rodada. */
export function deveImportarAgora(ag: AgendamentoReceita, ultimaRodada: string | null, agora: Date): boolean {
  if (!janelaAberta(ag, agora)) return false;
  if (ultimaRodada) {
    const ultima = new Date(ultimaRodada).getTime();
    if (Number.isFinite(ultima) && agora.getTime() - ultima < ag.intervalo_segundos * 1000) return false;
  }
  return true;
}

export type DependenciasDaRodada = {
  lerConfig: (admin: SupabaseClient, org: string) => Promise<{ baseUrl: string; apiKey: string } | null>;
  criarCliente: (cfg: { baseUrl: string; apiKey: string }) => ClienteReceitaDaBusca;
  consulta: (db: pg.PoolClient, org: string, canal: string | null) => Promise<ConsultaWhatsapp | null>;
};

export type EstadoDaRodada = "running" | "adiada" | "paused" | "completed";

async function mesclarBusca(db: pg.PoolClient, org: string, id: string, parte: Record<string, unknown>) {
  await db.query(
    "update prospecting_campaigns set search=search || $3::jsonb,updated_at=now() where organization_id=$1 and id=$2",
    [org, id, JSON.stringify(parte)],
  );
}

async function pausar(db: pg.PoolClient, org: string, id: string, motivo: string) {
  await db.query(
    "update prospecting_campaigns set status='paused',error=$3,updated_at=now() where organization_id=$1 and id=$2 and status='running'",
    [org, id, motivo],
  );
}

async function concluir(db: pg.PoolClient, org: string, id: string) {
  await db.query(
    "update prospecting_campaigns set status='completed',updated_at=now() where organization_id=$1 and id=$2 and status='running'",
    [org, id],
  );
}

export const MSG_BUSCA_ENCERRADA_PELO_PRAZO = "Busca encerrada pelo prazo.";

/** Quem ainda espera envio: sem nenhum, a campanha pode concluir. */
async function pendentesDeEnvio(db: pg.PoolClient, org: string, id: string): Promise<number> {
  return Number(
    (
      await db.query<{ n: number }>(
        "select count(*)::int as n from prospecting_candidates where organization_id=$1 and campaign_id=$2 and status in ('new','queued','sending')",
        [org, id],
      )
    ).rows[0]?.n ?? 0,
  );
}

/** A campanha nasceu de uma busca na Receita (`search.origem`). */
export function ehBuscaReceita(search: unknown): search is BuscaDaReceita {
  return typeof search === "object" && search !== null && (search as { origem?: unknown }).origem === "receita";
}

/** Passou a duração. `termina_em` ilegível conta como vencido: a campanha nunca roda para sempre. */
export function buscaReceitaVencida(termina_em: unknown, agora: Date): boolean {
  const fim = typeof termina_em === "string" ? new Date(termina_em).getTime() : NaN;
  return !Number.isFinite(fim) || agora.getTime() > fim;
}

/** A busca acabou: passou a duração, ou a base esgotou (a fila decide o resto). */
export function buscaReceitaTerminou(s: Pick<BuscaDaReceita, "termina_em" | "esgotada">, agora: Date): boolean {
  return s.esgotada || buscaReceitaVencida(s.termina_em, agora);
}

export async function rodadaReceita(
  db: pg.PoolClient,
  admin: SupabaseClient,
  c: Campaign,
  agora: Date,
  requestId: string,
  deps: DependenciasDaRodada,
): Promise<{ estado: EstadoDaRodada; inseridos: number }> {
  const org = c.organization_id;
  const s = c.search as BuscaDaReceitaComRelogio;
  if (buscaReceitaVencida(s.termina_em, agora)) {
    // Prazo vencido: para de IMPORTAR e de enfileirar, mas quem já está na fila termina
    // de ser abordado. Os novos que não chegaram à fila saem com o motivo à vista.
    await db.query(
      "update prospecting_candidates set status='skipped',error=$3,updated_at=now() where organization_id=$1 and campaign_id=$2 and status='new'",
      [org, c.id, MSG_BUSCA_ENCERRADA_PELO_PRAZO],
    );
    if ((await pendentesDeEnvio(db, org, c.id)) === 0) {
      await concluir(db, org, c.id);
      return { estado: "completed", inseridos: 0 };
    }
    return { estado: "running", inseridos: 0 };
  }

  let inseridos = 0;
  let estado: EstadoDaRodada = "running";
  const adiada = s.adiada_ate ? new Date(s.adiada_ate).getTime() > agora.getTime() : false;
  if (!s.esgotada && !adiada && deveImportarAgora(s.agendamento, s.ultima_importacao_em ?? null, agora)) {
    const cfg = await deps.lerConfig(admin, org);
    if (!cfg) {
      await pausar(db, org, c.id, MSG_RECEITA_NAO_CONFIGURADA);
      return { estado: "paused", inseridos: 0 };
    }
    const marca = { ultima_importacao_em: agora.toISOString(), adiada_ate: null };
    await mesclarBusca(db, org, c.id, marca);
    const comRelogio = { ...c, search: { ...s, ...marca } } as Campaign;
    // O saldo vem de carona em cada página; vale o da última, inclusive se o lote falhar.
    const cliente = deps.criarCliente(cfg);
    let creditos: number | undefined;
    const observado: ClienteReceitaDaBusca = {
      detalharEmpresa: (cnpj) => cliente.detalharEmpresa(cnpj),
      listarEmpresas: async (...args) => {
        const pagina = await cliente.listarEmpresas(...args);
        creditos = pagina.creditosRestantes ?? creditos;
        return pagina;
      },
    };
    try {
      const r = await importarLoteReceita(db, org, comRelogio, observado, agora);
      inseridos = r.inseridos;
      if (r.inseridos > 0) {
        void audit({
          action: "prospecting.changed",
          organizationId: org,
          bypassedRls: true,
          resourceType: "prospecting_campaign",
          resourceId: c.id,
          requestId,
          metadata: { operation: "receita_importacao", inseridos: r.inseridos, pulados: r.pulados, esgotou: r.esgotou },
        });
      }
    } catch (error) {
      if (error instanceof ReceitaApiError && ["auth", "forbidden", "invalid"].includes(error.kind)) {
        const motivo =
          error.kind === "auth"
            ? MSG_RECEITA_CHAVE_RECUSADA
            : error.kind === "forbidden"
              ? MSG_RECEITA_SEM_ACESSO
              : MSG_RECEITA_FILTROS_RECUSADOS;
        await pausar(db, org, c.id, motivo);
        return { estado: "paused", inseridos: 0 };
      }
      // Passageiro (limite, API fora, falha inesperada): só adia. A campanha segue.
      const espera = Math.max(
        error instanceof ReceitaApiError && error.retryAfterMs ? error.retryAfterMs : 0,
        ADIAMENTO_MINIMO_MS,
      );
      await mesclarBusca(db, org, c.id, { adiada_ate: new Date(agora.getTime() + espera).toISOString() });
      logger.warn("[prospecting.receita] importação adiada", {
        organization_id: org,
        campaign_id: c.id,
        kind: error instanceof ReceitaApiError ? error.kind : "inesperado",
        espera_ms: espera,
      });
      // Sem `return`: o que já foi importado ainda é conferido e enfileirado nesta rodada.
      estado = "adiada";
    } finally {
      void registrarCreditos(admin, org, creditos);
    }
  }

  // WhatsApp antes de enfileirar: quem não tem sai da seleção (`verificarWhatsappPendentes`).
  // Só com a janela do agendamento aberta: fora dela a consulta não roda a cada minuto.
  const config = campaignConfigSchema.safeParse(c.config);
  let consultar: ConsultaWhatsapp | null = null;
  if (s.enriquecimento.verificar_whatsapp && janelaAberta(s.agendamento, agora)) {
    consultar = await deps.consulta(db, org, config.success ? config.data.channel_session_id : null);
    if (consultar)
      await verificarWhatsappPendentes(
        db,
        org,
        requestId,
        Date.now() + PRAZO_DA_VERIFICACAO_MS,
        c.id,
        TETO_DE_WHATSAPP_POR_RODADA,
        consultar,
      );
  }

  // Os novos (`new`) entram na fila pela mesma porta da ativação. Com verificação ligada e
  // conexão capaz, só quem já tem veredito; sem conexão capaz, a verificação não trava a fila.
  if (config.success) {
    const exigeVeredito = s.enriquecimento.verificar_whatsapp && consultar !== null;
    const novos = (
      await db.query<Candidate>(
        "select * from prospecting_candidates where organization_id=$1 and campaign_id=$2 and status='new' " +
          "and ($3::boolean = false or data->'whatsapp' is not null or nullif(trim(data->>'phone'),'') is null) order by created_at,id limit 200",
        [org, c.id, exigeVeredito],
      )
    ).rows;
    if (novos.length > 0) await enfileirarCandidatos(db, admin, org, c, config.data, novos);
  }

  // Encerramento por base esgotada: só quando nada mais espera envio.
  const atual = (
    await db.query<{ search: BuscaDaReceita }>(
      "select search from prospecting_campaigns where organization_id=$1 and id=$2",
      [org, c.id],
    )
  ).rows[0]?.search;
  if (atual?.esgotada) {
    if ((await pendentesDeEnvio(db, org, c.id)) === 0) {
      await concluir(db, org, c.id);
      return { estado: "completed", inseridos };
    }
  }
  return { estado, inseridos };
}
