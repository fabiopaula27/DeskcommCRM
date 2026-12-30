import type pg from "pg";

import { normalizeProspectPhone, type AgendamentoReceita, type BuscaDaReceita, type Prospect } from "../schema";
import { gravarCandidatos, withProspectingLock, type Campaign } from "../store";
import { ReceitaApiError, type EmpresaReceita, type SocioReceita } from "./cliente";
import type { FiltrosReceita } from "./filtros";
import { buscaReceitaInputSchema } from "./busca-schema";

/**
 * BUSCA NA RECEITA → CANDIDATOS. Só cria a campanha (rascunho) e grava em
 * `prospecting_candidates`. Contato, negócio e conversa NÃO nascem aqui: quem os cria é a
 * esteira de sempre, na vez do envio — esta peça nunca toca `contacts`/`crm_leads`.
 */

/** Qualificações de sócio que administram (tabela da Receita): 5, 10, 16 e 49. */
export const QUALIFICACOES_ADMIN = new Set([5, 10, 16, 49]);

/** Página da API (até 100 por chamada) e teto de páginas por lote (evita um lote varrer a base inteira). */
const PAGINA_PADRAO = 100;
const PAGINAS_POR_LOTE = 10;

export type ClienteReceitaDaBusca = {
  listarEmpresas(
    f: FiltrosReceita,
    cursor?: string | null,
    limite?: number,
  ): Promise<{ empresas: EmpresaReceita[]; proximo: string | null; creditosRestantes?: number }>;
  detalharEmpresa(cnpj: string): Promise<EmpresaReceita & { socios: SocioReceita[] }>;
};

export type EntradaDaBuscaReceita = {
  name: string;
  niche: string;
  blacklist_cnpjs: string[];
  filtros: FiltrosReceita;
  agendamento: AgendamentoReceita;
  enriquecimento: BuscaDaReceita["enriquecimento"];
};

const soDigitos = (v: string) => v.replace(/\D/g, "");

export function empresaParaProspect(
  e: EmpresaReceita,
  socios: SocioReceita[] | null,
  apenasAdmin: boolean,
): Prospect {
  const custom: Record<string, string> = { cnpj: e.cnpj, razao_social: e.razao_social ?? "" };
  if (socios) {
    const nomes = socios
      .filter((s) => !apenasAdmin || QUALIFICACOES_ADMIN.has(s.qualificacao))
      .map((s) => s.nome.trim())
      .filter(Boolean);
    if (nomes.length > 0) custom.socio_administrador = nomes.join(", ");
  }
  const local = [e.municipio, e.uf].filter((v) => v !== null && v !== undefined && v !== "").join("/");
  return {
    key: `cnpj:${e.cnpj}`,
    name: (e.nome_fantasia?.trim() || e.razao_social?.trim() || e.cnpj).slice(0, 200),
    phone: e.telefone ? normalizeProspectPhone(e.telefone) : null,
    website: null,
    category: e.cnae_principal != null ? String(e.cnae_principal) : null,
    address: local || null,
    maps_url: null,
    rating: null,
    reviews: null,
    emails: e.email ? [e.email] : [],
    socials: [],
    custom_fields: custom,
  };
}

/** Data (AAAA-MM-DD) de `agora` no fuso da busca. */
export function diaNoFuso(agora: Date, fuso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}

/**
 * Cria a campanha `draft` (status padrão da tabela) com `search: BuscaDaReceita`.
 * Idempotente por `request_id`, como `importarPlanilha`. `search_status='succeeded'`
 * pelo mesmo motivo da planilha: não há `run_id` de provedor a sincronizar.
 * `actor` não é gravado aqui — a auditoria é da rota, como na importação.
 */
export async function criarBuscaReceita(
  pool: pg.Pool,
  org: string,
  requestId: string,
  _actor: string,
  input: EntradaDaBuscaReceita,
  agora: Date = new Date(),
): Promise<{ campaign: Campaign; repetida: boolean }> {
  // Valida ANTES do lock: entrada inválida nunca chega ao banco (ZodError sobe para a rota).
  const v = buscaReceitaInputSchema.parse(input);
  const termina = new Date(agora.getTime() + v.agendamento.semanas * 7 * 86_400_000);
  if (!Number.isFinite(termina.getTime())) throw new RangeError("Data de término da busca inválida.");
  return withProspectingLock(pool, org, async (db) => {
    const prior = await db.query<Campaign>(
      "select * from prospecting_campaigns where organization_id=$1 and request_id=$2",
      [org, requestId],
    );
    if (prior.rows[0]) return { campaign: prior.rows[0], repetida: true };
    const search: BuscaDaReceita = {
      origem: "receita",
      name: v.name,
      niche: v.niche,
      blacklist_cnpjs: v.blacklist_cnpjs,
      filtros: v.filtros,
      agendamento: v.agendamento,
      enriquecimento: v.enriquecimento,
      cursor: null,
      importados_hoje: 0,
      dia_da_contagem: null,
      termina_em: termina.toISOString(),
      esgotada: false,
    };
    const { rows } = await db.query<Campaign>(
      "insert into prospecting_campaigns(organization_id,request_id,name,search,search_status,config) values($1,$2,$3,$4,'succeeded',$5::jsonb) returning *",
      // Contato e negócio só na primeira mensagem (`comEntradaDaOrigem` força o mesmo ao iniciar).
      [org, requestId, v.name, search, JSON.stringify({ funnel_entry: "on_send" })],
    );
    return { campaign: rows[0]!, repetida: false };
  });
}

/**
 * Um lote: até `limite_diario - importados_hoje` empresas (contagem por dia no fuso).
 *
 * **Quem chama DEVE segurar `withProspectingLock` da organização** (o cron da busca): esta
 * função não abre lock nem transação. O estado (`cursor`, `importados_hoje`, `esgotada`) é
 * gravado ao fim de CADA página — e também quando a API falha no meio —, então um erro
 * não perde o que já entrou nem depende de transação de quem chama.
 *
 * CURSOR: a API devolve as empresas com `cnpj > cursor`, em ordem de CNPJ, e o
 * `proximo_cursor` dela é o último CNPJ da página. Por isso o cursor gravado é sempre o
 * ÚLTIMO CNPJ PROCESSADO: quando o limite corta a página no meio, a próxima rodada retoma
 * exatamente do seguinte (nenhum item da página é perdido; não há offset a guardar).
 * `esgotada` só vira `true` com `proximo === null` E a última página consumida inteira.
 *
 * Pula blacklist; sem `permitir_duplicados`, pula CNPJ que já é candidato na organização
 * (por `place_id` `cnpj:<cnpj>` ou `cnpj:<cnpj>:<campanha>`). Com duplicados, a chave vira
 * `cnpj:<cnpj>:<campanha>` — mas o `unique` de telefone por organização continua valendo,
 * então o mesmo telefone não entra duas vezes (conta como pulado).
 * `not_found` no detalhe pula a empresa; qualquer outro erro da API sobe (é da campanha).
 */
export async function importarLoteReceita(
  db: pg.PoolClient,
  org: string,
  campanha: Campaign,
  cliente: ClienteReceitaDaBusca,
  agora: Date,
): Promise<{ inseridos: number; pulados: number; esgotou: boolean }> {
  const s = campanha.search as BuscaDaReceita;
  const hoje = diaNoFuso(agora, s.agendamento.fuso);
  const jaHoje = s.dia_da_contagem === hoje ? s.importados_hoje : 0;
  let restante = s.agendamento.limite_diario - jaHoje;
  if (restante <= 0 || s.esgotada) return { inseridos: 0, pulados: 0, esgotou: s.esgotada };

  const blacklist = new Set(s.blacklist_cnpjs.map(soDigitos));
  const { dados_socios, apenas_socio_admin, permitir_duplicados } = s.enriquecimento;
  let cursor = s.cursor;
  let esgotou = false;
  let inseridos = 0;
  let pulados = 0;
  // O que já foi gravado em `search`/contadores — cada persistência grava só a diferença.
  let insGravados = 0;
  let pulGravados = 0;

  const persistir = async () => {
    const novo: BuscaDaReceita = {
      ...s,
      cursor,
      importados_hoje: jaHoje + inseridos,
      dia_da_contagem: hoje,
      esgotada: esgotou,
    };
    await db.query(
      // A contagem (`search.contagem`) tem dono próprio (o botão/a criação): o valor do banco
      // vence o que este lote leu no começo.
      "update prospecting_campaigns set search=$3::jsonb || case when search ? 'contagem' then jsonb_build_object('contagem',search->'contagem') else '{}'::jsonb end,result_count=coalesce(result_count,0)+$4,skipped_count=coalesce(skipped_count,0)+$5,updated_at=now() where organization_id=$1 and id=$2",
      [org, campanha.id, novo, inseridos - insGravados, pulados - pulGravados],
    );
    insGravados = inseridos;
    pulGravados = pulados;
  };

  try {
    for (let pagina = 0; pagina < PAGINAS_POR_LOTE && restante > 0 && !esgotou; pagina++) {
      const { empresas, proximo } = await cliente.listarEmpresas(
        s.filtros,
        cursor,
        Math.min(restante, PAGINA_PADRAO),
      );

      const naOrg = new Set<string>();
      if (!permitir_duplicados && empresas.length > 0) {
        const r = await db.query<{ place_id: string }>(
          "select place_id from prospecting_candidates where organization_id=$1 and (place_id = any($2::text[]) or place_id like any($3::text[]))",
          [org, empresas.map((e) => `cnpj:${e.cnpj}`), empresas.map((e) => `cnpj:${e.cnpj}:%`)],
        );
        for (const row of r.rows) naOrg.add(row.place_id.split(":")[1] ?? "");
      }

      let consumidas = 0;
      for (const e of empresas) {
        if (restante <= 0) break;
        if (blacklist.has(soDigitos(e.cnpj)) || naOrg.has(e.cnpj)) {
          pulados++;
        } else {
          let socios: SocioReceita[] | null = null;
          let pular = false;
          if (dados_socios) {
            try {
              socios = (await cliente.detalharEmpresa(e.cnpj)).socios;
            } catch (err) {
              if (!(err instanceof ReceitaApiError && err.kind === "not_found")) throw err;
              pular = true;
            }
          }
          if (pular) pulados++;
          else {
            const p = empresaParaProspect(e, socios, apenas_socio_admin);
            if (permitir_duplicados) p.key = `cnpj:${e.cnpj}:${campanha.id}`;
            const { inseridos: n } = await gravarCandidatos(db, org, campanha.id, [p]);
            if (n > 0) {
              inseridos += n;
              restante -= n;
            } else pulados++;
          }
        }
        consumidas++;
        cursor = e.cnpj;
      }
      if (consumidas === empresas.length) {
        if (proximo !== null) cursor = proximo;
        else esgotou = true;
      }
      await persistir();
    }
  } catch (err) {
    // `cursor` aponta para a última empresa processada: a próxima rodada retoma dali.
    await persistir();
    throw err;
  }
  return { inseridos, pulados, esgotou };
}
