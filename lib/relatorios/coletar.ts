/**
 * Junta os números do relatório para o PDF, pelas MESMAS funções das abas
 * (migrations 9111 e 9112, e `fn_uso_de_ia`). Cada seção é independente: a que
 * falhar (ex.: migration não aplicada) vira `null` e o PDF a omite.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ABAS_DO_PDF, type AbaDoPdf } from "./abas";
import { tokensDe } from "./ia";
import { metaVsRealizadoPorDia } from "./metas";
import type { DadosDoRastreador } from "./rastreador";
import { carregarDadosDoRastreador } from "./rastreador-carga";
import { preencherDias } from "./series";
import { gastoEstimadoUsd } from "./templates";

export type Nomeador = (ids: string[]) => Promise<Map<string, string>>;

/** `null` quer dizer que a consulta do cartão falhou. */
export type Cartao = { atual: number | null; anterior: number | null };

/** Intervalo imediatamente anterior, com exatamente o mesmo tamanho em ms. */
export function periodoAnterior(from: Date, to: Date): { from: Date; to: Date } {
  return { from: new Date(from.getTime() - (to.getTime() - from.getTime())), to: new Date(from.getTime()) };
}

export type DadosDoPdf = {
  periodo: { de: string; ate: string };
  abas: AbaDoPdf[];
  resumo: { conversas: Cartao; leads: Cartao; vendas: Cartao; receita_cents: Cartao };
  atendimento: {
    conversas: number;
    ativas: number;
    pausadas: number;
    primeira_resposta_s: number | null;
    enviadas: number;
    enviadas_ia: number;
    recebidas: number;
    por_dia: { dia: string; total: number }[];
    canais: { rotulo: string; total: number }[];
    atendentes: { nome: string; conversas: number; mensagens: number; vendas: number }[];
  } | null;
  leads: {
    leads: number;
    convertidos: number;
    vendas: number;
    receita_cents: number;
    por_dia: { dia: string; total: number }[];
    origens: { rotulo: string; total: number }[];
    vendedores: { nome: string; leads: number; vendas: number; receita_cents: number }[];
  } | null;
  funil: { funis: { nome: string; leads: number; valor_cents: number }[] } | null;
  metas: { alvo: number; realizado: number; produtos_itens: number; produtos_receita_cents: number; top_produtos: { nome: string; quantidade: number; receita_cents: number }[] } | null;
  templates: { enviados: number; respondidos: number; gasto_usd: number } | null;
  ia: { tokens: number; custo_cents: number; turnos: number } | null;
  rastreador: DadosDoRastreador | null;
};

type Rpc = { data: unknown; error: unknown };

export async function coletarDadosDoPdf(
  supabase: SupabaseClient,
  args: { orgId: string; tz: string; from: Date; to: Date; de: string; ate: string },
  nomear: Nomeador,
  /**
   * Leitor do Rastreador. Padrão: o mesmo `supabase`, filtrado pela org. A rota do
   * PDF passa um com service role, porque a tabela de regras do Google não tem policy.
   */
  rastrear: () => Promise<DadosDoRastreador | null> = () =>
    carregarDadosDoRastreador(supabase, { orgId: args.orgId, from: args.from, to: args.to, tz: args.tz }),
  abas: AbaDoPdf[] = [...ABAS_DO_PDF],
): Promise<DadosDoPdf> {
  const base = { p_org: args.orgId, p_from: args.from.toISOString(), p_to: args.to.toISOString() };
  const comTz = { ...base, p_tz: args.tz };
  const chamar = (nome: string, a: Record<string, unknown>) =>
    // O builder do PostgREST é "thenable" mas NÃO tem `.catch` — chamar direto
    // lançava e derrubava o PDF inteiro. `then(ok, ko)` cobre os dois casos.
    Promise.resolve()
      .then(() => supabase.rpc(nome, a) as unknown as PromiseLike<Rpc>)
      .then(
        (r) => r,
        (e: unknown): Rpc => ({ data: null, error: e }),
      );

  const pede = (a: AbaDoPdf) => abas.includes(a);
  const nada: Promise<Rpc> = Promise.resolve({ data: null, error: null });
  const ant = periodoAnterior(args.from, args.to);
  const comTzAnt = { p_org: args.orgId, p_from: ant.from.toISOString(), p_to: ant.to.toISOString(), p_tz: args.tz };

  const [at, ld, atAnt, ldAnt, fu, me, pr, tp, ia, rastreador] = await Promise.all([
    // O resumo precisa de atendimento e leads sempre; o período atual é reaproveitado pelas seções.
    chamar("fn_relatorio_atendimento", { ...comTz, p_user: null }),
    chamar("fn_relatorio_leads", { ...comTz, p_owner: null }),
    chamar("fn_relatorio_atendimento", { ...comTzAnt, p_user: null }),
    chamar("fn_relatorio_leads", { ...comTzAnt, p_owner: null }),
    pede("funil") ? chamar("fn_relatorio_funil", { ...base, p_pipeline: null }) : nada,
    pede("metas") ? chamar("fn_relatorio_metas", { ...comTz, p_owner: null }) : nada,
    pede("metas") ? chamar("fn_relatorio_produtos", { ...comTz, p_owner: null }) : nada,
    pede("templates") ? chamar("fn_relatorio_templates", { ...comTz, p_template: null }) : nada,
    pede("ia")
      ? chamar("fn_uso_de_ia", {
          p_org: args.orgId,
          p_desde: args.from.toISOString(),
          p_ate: new Date(args.to.getTime() - 1).toISOString(),
          p_agent_id: null,
          p_purpose: null,
        })
      : nada,
    // Seção independente como as outras: falha vira null e o PDF a omite.
    pede("rastreador")
      ? Promise.resolve()
          .then(rastrear)
          .catch(() => null)
      : Promise.resolve(null),
  ]);
  const ok = (r: Rpc) => (r.error || !r.data ? null : (r.data as Record<string, any>)); // eslint-disable-line @typescript-eslint/no-explicit-any

  const A = ok(at);
  const L = ok(ld);
  const cartao = (atual: unknown, anterior: unknown): Cartao => ({
    atual: typeof atual === "number" ? atual : null,
    anterior: typeof anterior === "number" ? anterior : null,
  });
  const AA = ok(atAnt);
  const LA = ok(ldAnt);
  const resumo: DadosDoPdf["resumo"] = {
    conversas: cartao(A ? A.conversas_resumo?.total ?? 0 : null, AA ? AA.conversas_resumo?.total ?? 0 : null),
    leads: cartao(L ? L.leads_total ?? 0 : null, LA ? LA.leads_total ?? 0 : null),
    vendas: cartao(L ? L.vendas_total ?? 0 : null, LA ? LA.vendas_total ?? 0 : null),
    receita_cents: cartao(L ? L.receita_cents ?? 0 : null, LA ? LA.receita_cents ?? 0 : null),
  };
  const pedidoA = pede("atendimento") ? A : null;
  const pedidoL = pede("leads") ? L : null;
  const ids = [
    ...((pedidoA?.atendentes ?? []) as { user_id: string | null }[]).map((x) => x.user_id),
    ...((pedidoL?.vendedores ?? []) as { user_id: string | null }[]).map((x) => x.user_id),
  ].filter((x): x is string => !!x);
  const nomes = ids.length ? await nomear(ids) : new Map<string, string>();
  const nome = (id: string | null) => (id ? nomes.get(id) ?? "Pessoa" : "Sem atendente");
  const dias = (s: { dia: string; total: number }[] | undefined) =>
    preencherDias(s ?? [], args.from, args.to, args.tz, (dia) => ({ dia, total: 0 }));

  const F = pede("funil") ? ok(fu) : null;
  const M = pede("metas") ? ok(me) : null;
  const P = pede("metas") ? ok(pr) : null;
  const T = pede("templates") ? ok(tp) : null;
  const I = pede("ia") ? ok(ia) : null;

  let metas: DadosDoPdf["metas"] = null;
  if (M) {
    const serie = metaVsRealizadoPorDia(M.meses ?? [], dias([]).map((d) => d.dia), M.realizado_por_dia ?? []);
    metas = {
      alvo: Math.round((serie.at(-1)?.meta ?? 0) * 100) / 100,
      realizado: M.realizado ?? 0,
      produtos_itens: P?.itens_vendidos ?? 0,
      produtos_receita_cents: P?.receita_cents ?? 0,
      top_produtos: ((P?.top_produtos ?? []) as { nome: string; quantidade: number; receita_cents: number }[]).slice(0, 5),
    };
  }

  return {
    periodo: { de: args.de, ate: args.ate },
    abas,
    resumo,
    atendimento: pedidoA
      ? {
          conversas: pedidoA.conversas_resumo?.total ?? 0,
          ativas: pedidoA.conversas_resumo?.ativas ?? 0,
          pausadas: pedidoA.conversas_resumo?.pausadas ?? 0,
          primeira_resposta_s: pedidoA.conversas_resumo?.tempo_primeira_resposta_s ?? null,
          enviadas: pedidoA.mensagens?.enviadas ?? 0,
          enviadas_ia: pedidoA.mensagens?.ia ?? 0,
          recebidas: pedidoA.mensagens?.recebidas ?? 0,
          por_dia: dias(pedidoA.conversas_por_dia),
          canais: ((pedidoA.por_canal ?? []) as { canal: string; total: number }[]).map((c) => ({ rotulo: c.canal, total: c.total })),
          atendentes: ((pedidoA.atendentes ?? []) as { user_id: string | null; conversas: number; mensagens: number; vendas: number }[])
            .slice(0, 10)
            .map((x) => ({ nome: nome(x.user_id), conversas: x.conversas, mensagens: x.mensagens, vendas: x.vendas })),
        }
      : null,
    leads: pedidoL
      ? {
          leads: pedidoL.leads_total ?? 0,
          convertidos: pedidoL.convertidos ?? 0,
          vendas: pedidoL.vendas_total ?? 0,
          receita_cents: pedidoL.receita_cents ?? 0,
          por_dia: dias(pedidoL.leads_por_dia),
          origens: ((pedidoL.origens ?? []) as { origem: string; total: number }[]).map((o) => ({ rotulo: o.origem, total: o.total })),
          vendedores: ((pedidoL.vendedores ?? []) as { user_id: string | null; leads: number; vendas: number; receita_cents: number }[])
            .slice(0, 10)
            .map((x) => ({ nome: nome(x.user_id), leads: x.leads, vendas: x.vendas, receita_cents: x.receita_cents })),
        }
      : null,
    funil: F ? { funis: ((F.funis ?? []) as { nome: string; leads: number; valor_cents: number }[]) } : null,
    metas,
    templates: T
      ? { enviados: T.enviados ?? 0, respondidos: T.respondidos ?? 0, gasto_usd: gastoEstimadoUsd(T.por_template ?? []) }
      : null,
    ia: I
      ? {
          tokens: I.totais ? tokensDe(I.totais) : 0,
          custo_cents: Number(I.totais?.custo_cents ?? 0),
          turnos: I.totais?.turnos ?? 0,
        }
      : null,
    rastreador,
  };
}
