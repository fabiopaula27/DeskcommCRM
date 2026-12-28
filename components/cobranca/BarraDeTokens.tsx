import { Card } from "@/components/ui/card";
import { formatadorDeData } from "@/lib/cobranca/fuso";
import { formatarTokens, type SaldoDeTokens } from "@/lib/cobranca/tokens";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/**
 * O uso dos tokens de IA do plano em Plano e cobrança (spec planos em tokens).
 * Sem hooks: desenhada pelo servidor, no idioma de quem abriu.
 * Ilimitado (plano sem cota) diz isso e não desenha barra.
 */
export function BarraDeTokens({ saldo, idioma, fuso = null }: { saldo: SaldoDeTokens; idioma: Idioma; fuso?: string | null }) {
  const t = (texto: string) => traduzir(texto, idioma);

  if (saldo.cota_plano === null) {
    return (
      <Card className="max-w-xl p-6" data-tokens="ilimitado">
        <p className="text-sm font-medium">{t("Tokens de IA: sem limite")}</p>
      </Card>
    );
  }

  const pct = saldo.cota_plano > 0 ? Math.min(100, Math.round((saldo.usado_no_ciclo / saldo.cota_plano) * 100)) : 100;
  const renova = saldo.fim_do_ciclo
    ? formatadorDeData(idioma, fuso, { day: "2-digit", month: "2-digit" }).format(new Date(saldo.fim_do_ciclo))
    : null;
  const linha = t("{usado} de {cota} tokens")
    .replace("{usado}", formatarTokens(Math.min(saldo.usado_no_ciclo, saldo.cota_plano), idioma))
    .replace("{cota}", formatarTokens(saldo.cota_plano, idioma));
  const cor = pct >= 100 ? "bg-error-fg" : pct >= 80 ? "bg-warning-fg" : "bg-primary";

  return (
    <Card className="max-w-xl space-y-3 p-6" data-tokens="barra">
      <h2 className="text-sm font-semibold">{t("Tokens de IA")}</h2>
      <p className="text-sm" data-tokens="linha">
        {renova ? `${linha} · ${t("renova em {data}").replace("{data}", renova)}` : linha}
      </p>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={t("Tokens de IA")}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className={`h-full ${cor}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="text-sm text-muted-foreground" data-tokens="extras">
        {t("Tokens extras")}: {formatarTokens(saldo.extras_disponiveis, idioma)}
      </p>
    </Card>
  );
}
