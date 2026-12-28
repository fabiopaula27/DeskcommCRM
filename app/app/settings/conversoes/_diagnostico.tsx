/**
 * Aba "Diagnóstico" de Configurações › Conversões (0436): a saúde da
 * integração com o Google Ads em cinco cartões, cada um com o próximo passo,
 * e o "Verificar envio" — os leads rastreados de cada plataforma repartidos em
 * motivos que somam o total do Rastreador.
 */
import { DicaDoIndicador } from "@/app/app/relatorio-de-atendimento/_components/Kpi";
import type { ItemDoDiagnostico, Saude } from "@/lib/conversoes/historico";
import type { Balde, Verificacao } from "@/lib/conversoes/verificacao";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

import { LinkDoNegocio } from "./_linkDoNegocio";

const ESTILO: Record<Saude, string> = {
  ok: "border-emerald-500/40 bg-emerald-500/10",
  atencao: "border-amber-500/40 bg-amber-500/10",
  problema: "border-destructive/40 bg-destructive/10",
};

const ROTULO: Record<Saude, string> = { ok: "OK", atencao: "Atenção", problema: "Problema" };

/** O que cada cartão mede, numa frase (o círculo (i)). */
const DEFINICAO_DO_CARTAO: Record<ItemDoDiagnostico["chave"], string> = {
  conexao: "Se a conta do Google Ads está conectada e o envio está ligado.",
  chegando: "Quando o Google aceitou a última conversão enviada por este sistema.",
  falhas: "Envios que o Google recusou nos últimos 7 dias.",
  aguardando: "Envios que o Google recebeu e ainda não confirmou.",
  cobertura: "Quantos momentos do funil (etapas abertas e a venda) têm conversão configurada.",
};

const ROTULO_DO_BALDE: Record<Balde, string> = {
  enviados: "Enviados",
  aguardando_ou_erro: "Aguardando ou com erro",
  pulado_sem_atribuicao: "Pulado: sem identificador do anúncio",
  pulado_sem_contato: "Pulado: sem contato",
  pulado_plataforma_desconhecida: "Pulado: plataforma desconhecida",
  pulado_anterior_a_configuracao: "Pulado: antes da regra ser ligada",
  pulado_outro: "Pulado: outro motivo",
  nunca: "Nunca passou por etapa com regra",
};

const DEFINICAO_DO_BALDE: Record<Balde, string> = {
  enviados: "Leads com pelo menos um evento aceito pela plataforma.",
  aguardando_ou_erro: "Leads cujo evento falhou ou ainda espera a resposta da plataforma.",
  pulado_sem_atribuicao: "O evento não saiu porque o lead não tem o identificador do clique no anúncio.",
  pulado_sem_contato: "O evento não saiu porque o negócio não tem contato.",
  pulado_plataforma_desconhecida: "O evento não saiu porque a origem do lead não é uma plataforma conhecida.",
  pulado_anterior_a_configuracao: "O lead passou pela etapa antes de a regra ser ligada.",
  pulado_outro: "O evento não saiu por outro motivo gravado, como negócio sem valor.",
  nunca: "O lead ainda não passou por etapa com regra ligada. Não é erro: evento só nasce nesse momento.",
};

export function DiagnosticoGoogle({
  itens,
  idioma,
}: {
  itens: ItemDoDiagnostico[];
  idioma: Idioma;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  return (
    <section className="flex flex-col gap-3" data-testid="diagnostico-google">
      <h2 className="text-lg font-semibold">{t("Saúde da integração com o Google Ads")}</h2>
      <ul className="grid gap-3 md:grid-cols-2">
        {itens.map((item) => (
          <li
            key={item.chave}
            data-saude={item.saude}
            className={`flex flex-col gap-1 rounded-md border p-4 ${ESTILO[item.saude]}`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1 font-medium">
                {t(item.titulo)}
                <DicaDoIndicador definicao={t(DEFINICAO_DO_CARTAO[item.chave])} rotulo={t(item.titulo)} />
              </p>
              <span className="text-xs">{t(ROTULO[item.saude])}</span>
            </div>
            <p className="text-sm text-muted-foreground">{t(item.detalhe)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * "Verificar envio": um botão (link GET — a URL é o estado) e, depois do
 * clique, a repartição por plataforma. Cada motivo abre a lista de negócios.
 */
export function VerificarEnvio({
  verificacao,
  periodo,
  erro,
  fuso,
  idioma,
}: {
  verificacao: Verificacao | null;
  periodo: { de: string; ate: string };
  /** O fuso da organização: o período é contado nele, como no Rastreador. */
  fuso: string;
  erro: boolean;
  idioma: Idioma;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const fmt = (iso: string) => new Date(iso).toLocaleDateString(idioma, { timeZone: fuso });
  return (
    <section className="flex flex-col gap-3 rounded-md border p-4" data-testid="verificar-envio">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t("Verificar envio")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Os leads rastreados do período, no mesmo número do Rastreador, separados pelo que aconteceu com o envio.")}{" "}
            {fmt(periodo.de)} – {fmt(periodo.ate)}
          </p>
        </div>
        <a
          href="?aba=diagnostico&verificar=1"
          className="rounded-md border bg-primary px-4 py-2 text-sm text-primary-foreground"
        >
          {t(verificacao ? "Verificar de novo" : "Verificar envio")}
        </a>
      </div>
      {erro && (
        <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm">
          {t("Não consegui verificar agora. Tente de novo em instantes.")}
        </p>
      )}
      {verificacao && (
        <div className="grid gap-4 md:grid-cols-2">
          {(
            [
              ["meta_ads", "Meta"],
              ["google_ads", "Google"],
            ] as const
          ).map(([p, nome]) => {
            const v = verificacao[p];
            return (
              <div key={p} className="flex flex-col gap-2" data-testid={`verificacao-${p}`}>
                <p className="flex items-center gap-1 font-medium">
                  {nome}: {v.rastreados} {t(v.rastreados === 1 ? "lead rastreado" : "leads rastreados")}
                  <DicaDoIndicador
                    definicao={t("Contatos do período que chegaram rastreados por esta plataforma — o mesmo número de Leads do anúncio no Rastreador.")}
                    rotulo={nome}
                  />
                </p>
                {v.rastreados === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("Nenhum lead rastreado no período.")}</p>
                ) : (
                  <ul className="flex flex-col divide-y rounded-md border text-sm">
                    {v.baldes.map((b) => (
                      <li key={b.balde}>
                        <details>
                          <summary className="flex cursor-pointer items-center justify-between gap-3 p-2">
                            <span className="flex items-center gap-1">
                              {t(ROTULO_DO_BALDE[b.balde])}
                              <DicaDoIndicador
                                definicao={t(DEFINICAO_DO_BALDE[b.balde])}
                                rotulo={t(ROTULO_DO_BALDE[b.balde])}
                              />
                            </span>
                            <span className="font-semibold tabular-nums" data-testid={`balde-${b.balde}`}>
                              {b.total}
                            </span>
                          </summary>
                          <ul className="flex flex-col gap-1 border-t bg-muted/30 p-2 text-xs">
                            {b.itens.map((i, n) => (
                              <li key={`${i.leadId ?? "sem"}-${n}`}>
                                {i.leadId ? (
                                  <LinkDoNegocio className="underline underline-offset-2" leadId={i.leadId}>
                                    {i.titulo ?? t("(sem título)")}
                                  </LinkDoNegocio>
                                ) : (
                                  <span>
                                    {i.titulo ?? t("(sem título)")} · {t("sem negócio")}
                                  </span>
                                )}
                              </li>
                            ))}
                            {b.total > b.itens.length && (
                              <li className="text-muted-foreground">
                                {t("e mais")} {b.total - b.itens.length}
                              </li>
                            )}
                          </ul>
                        </details>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
