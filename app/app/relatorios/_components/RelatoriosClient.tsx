"use client";

/**
 * Relatórios: o período no topo vale para todas as abas. As datas da tela são
 * dias no fuso da organização; viram instantes só na hora de buscar (`to` é o
 * início do dia seguinte, então o último dia entra inteiro).
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";
import { useRelatorio } from "@/hooks/relatorios/useRelatorio";
import type { AbaDoPdf } from "@/lib/relatorios/abas";
import { inicioDoDia, somarDias } from "@/lib/relatorios/periodo";

import { AbaAtendimento } from "./AbaAtendimento";
import { AbaEnvioAgendado } from "./AbaEnvioAgendado";
import { AbaFunil } from "./AbaFunil";
import { AbaIA } from "./AbaIA";
import { AbaLeadsEVendas } from "./AbaLeadsEVendas";
import { AbaMetasEProdutos } from "./AbaMetasEProdutos";
import { AbaRastreador } from "./AbaRastreador";
import { AbaTemplates } from "./AbaTemplates";
import { EscolhaDeAbas } from "./EscolhaDeAbas";

export type Pessoa = { user_id: string; nome: string };
export type FunilOpcao = { id: string; nome: string };

export type FiltrosDoRelatorio = { from: string; to: string };

const ABAS = [
  { valor: "atendimento", rotulo: "Atendimento" },
  { valor: "templates", rotulo: "Templates Oficiais" },
  { valor: "leads", rotulo: "Leads & Vendas" },
  { valor: "metas", rotulo: "Metas & Produtos" },
  { valor: "funil", rotulo: "Funil" },
  { valor: "rastreador", rotulo: "Rastreador" },
  { valor: "ia", rotulo: "Consumo de IA" },
  { valor: "envio", rotulo: "Envio agendado" },
] as const;

const DIA = /^\d{4}-\d{2}-\d{2}$/;

type ValorDaAba = (typeof ABAS)[number]["valor"];

function abaValida(v: string | null): v is ValorDaAba {
  return ABAS.some((a) => a.valor === v);
}

/** Nome do arquivo vindo do `content-disposition`; sem ele, um nome genérico. */
function nomeDoArquivo(disposicao: string | null): string {
  const m = disposicao?.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
  const bruto = m?.[1] ?? m?.[2];
  if (!bruto) return "Relatorio.pdf";
  try {
    return decodeURIComponent(bruto);
  } catch {
    return bruto;
  }
}

async function mensagemDeErro(r: Response, padrao: string): Promise<string> {
  try {
    const corpo = (await r.json()) as { error?: { message?: string } };
    return corpo.error?.message || padrao;
  } catch {
    return padrao;
  }
}

/**
 * Aviso de período zerado: lê o mesmo resumo que a tela já mostra (mesma chave
 * de cache das abas). Só avisa; não bloqueia a geração.
 */
function AvisoDePeriodoVazio({ periodo }: { periodo: FiltrosDoRelatorio }) {
  const t = useT();
  const atendimento = useRelatorio<{ disponivel: true; conversas_resumo: { total: number } }>("atendimento", periodo);
  const leads = useRelatorio<{ disponivel: true; leads_total: number }>("leads", periodo);
  const a = atendimento.data?.data;
  const l = leads.data?.data;
  const vazio = !!a?.disponivel && !!l?.disponivel && a.conversas_resumo.total === 0 && l.leads_total === 0;
  if (!vazio) return null;
  return (
    <p role="status" className="rounded-md border border-border bg-bg p-3 text-sm text-warning-fg">
      {t("Não há dados neste período; o PDF sairá vazio.")}
    </p>
  );
}

export function RelatoriosClient({
  periodoInicial,
  tz,
  moeda,
  pessoas,
  funis,
  filas = [],
}: {
  periodoInicial: { from: string; to: string };
  tz: string;
  moeda: string;
  pessoas: Pessoa[];
  funis: FunilOpcao[];
  filas?: { id: string; nome: string }[];
}) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const busca = useSearchParams();

  const abaDaUrl = busca.get("aba");
  const [aba, setAba] = useState<ValorDaAba>(abaValida(abaDaUrl) ? abaDaUrl : "atendimento");
  // Período da URL só vale se for dia válido e em ordem; senão, o padrão.
  const deUrl = busca.get("de");
  const ateUrl = busca.get("ate");
  const urlValida =
    !!deUrl && !!ateUrl && DIA.test(deUrl) && DIA.test(ateUrl) && deUrl <= ateUrl &&
    !Number.isNaN(Date.parse(deUrl)) && !Number.isNaN(Date.parse(ateUrl));
  const [de, setDe] = useState(urlValida ? deUrl : periodoInicial.from);
  const [ate, setAte] = useState(urlValida ? ateUrl : periodoInicial.to);
  const [aplicado, setAplicado] = useState({ de, ate });

  const filtros: FiltrosDoRelatorio = useMemo(
    () => ({
      from: inicioDoDia(aplicado.de, tz).toISOString(),
      to: inicioDoDia(somarDias(aplicado.ate, 1), tz).toISOString(),
    }),
    [aplicado, tz],
  );

  const periodoInvalido = !de || !ate || de > ate;
  // O PDF segue os campos, não o que foi aplicado: quem muda a data e clica em
  // Baixar espera o período que está vendo.
  const periodoDosCampos = periodoInvalido
    ? { from: "", to: "" }
    : { from: inicioDoDia(de, tz).toISOString(), to: inicioDoDia(somarDias(ate, 1), tz).toISOString() };

  const [janelaAberta, setJanelaAberta] = useState(false);
  const [abasDoPdf, setAbasDoPdf] = useState<AbaDoPdf[] | null>(null);
  const [gerando, setGerando] = useState(false);
  const podeGerar = !periodoInvalido && !gerando && (abasDoPdf === null || abasDoPdf.length > 0);

  async function gerarPdf() {
    if (!podeGerar) return;
    const q = new URLSearchParams(periodoDosCampos);
    if (abasDoPdf !== null) q.set("abas", abasDoPdf.join(","));
    const padrao = t("Não consegui gerar o PDF agora.");
    setGerando(true);
    try {
      const r = await fetch(`/api/v1/reports/pdf?${q.toString()}`, { credentials: "same-origin" });
      if (!r.ok) {
        toast.error(await mensagemDeErro(r, padrao));
        return;
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = nomeDoArquivo(r.headers.get("content-disposition"));
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setJanelaAberta(false);
    } catch {
      toast.error(padrao);
    } finally {
      setGerando(false);
    }
  }

  function gravarNaUrl(proxima: { aba?: string; de?: string; ate?: string }) {
    const p = new URLSearchParams(busca.toString());
    for (const [k, v] of Object.entries(proxima)) if (v) p.set(k, v);
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  }

  function aplicar() {
    if (periodoInvalido) return;
    setAplicado({ de, ate });
    gravarNaUrl({ de, ate });
  }

  return (
    <div id="relatorio-impressao" className="flex flex-col gap-6 md:p-6 print:p-0">
      {/* PDF pela impressão do navegador: só o relatório vai para o papel, sem o
          menu e a barra do app (que vivem fora desta árvore). */}
      <style>{`@media print {
        body * { visibility: hidden; }
        #relatorio-impressao, #relatorio-impressao * { visibility: visible; }
        #relatorio-impressao { position: absolute; inset: 0 auto auto 0; width: 100%; }
        @page { margin: 12mm; }
      }`}</style>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("Relatórios")}</h1>
          <p className="text-sm text-text-muted">
            {t("Como a empresa foi no período escolhido.")}
            <span className="hidden print:inline">
              {" "}
              {aplicado.de.split("-").reverse().join("/")} – {aplicado.ate.split("-").reverse().join("/")}
            </span>
          </p>
        </div>
        <form
          className="flex flex-wrap items-end gap-2 print:hidden"
          onSubmit={(e) => {
            e.preventDefault();
            aplicar();
          }}
        >
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("De")}
            <Input type="date" value={de} max={ate} onChange={(e) => setDe(e.target.value)} className="w-40" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Até")}
            <Input type="date" value={ate} min={de} onChange={(e) => setAte(e.target.value)} className="w-40" />
          </label>
          <Button type="submit" disabled={periodoInvalido}>
            {t("Aplicar")}
          </Button>
          {/* PDF gerado no servidor: o mesmo arquivo do envio agendado. */}
          <Button type="button" variant="outline" disabled={periodoInvalido} onClick={() => setJanelaAberta(true)}>
            {t("Baixar PDF")}
          </Button>
        </form>
      </header>

      <Dialog open={janelaAberta} onOpenChange={(v) => !gerando && setJanelaAberta(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Baixar PDF")}</DialogTitle>
            <DialogDescription>{t("Escolha as abas que entram no PDF.")}</DialogDescription>
          </DialogHeader>
          <EscolhaDeAbas valor={abasDoPdf} onChange={setAbasDoPdf} />
          {janelaAberta && !periodoInvalido ? <AvisoDePeriodoVazio periodo={periodoDosCampos} /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={gerando} onClick={() => setJanelaAberta(false)}>
              {t("Cancelar")}
            </Button>
            <Button type="button" disabled={!podeGerar} onClick={() => void gerarPdf()}>
              {gerando ? t("Gerando…") : t("Gerar PDF")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Tabs
        value={aba}
        onValueChange={(v) => {
          if (!abaValida(v)) return;
          setAba(v);
          gravarNaUrl({ aba: v });
        }}
      >
        <TabsList className="flex h-auto w-full flex-wrap justify-start print:hidden">
          {ABAS.map((a) => (
            <TabsTrigger
              key={a.valor}
              value={a.valor}
              // Aba aberta em destaque (cor da marca), para saber onde se está no painel.
              className="text-text-muted hover:text-text data-[state=active]:bg-accent data-[state=active]:font-semibold data-[state=active]:text-white data-[state=active]:shadow-sm"
            >
              {t(a.rotulo)}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="atendimento" className="mt-4">
          <AbaAtendimento filtros={filtros} moeda={moeda} pessoas={pessoas} filas={filas} />
        </TabsContent>
        <TabsContent value="leads" className="mt-4">
          <AbaLeadsEVendas filtros={filtros} moeda={moeda} pessoas={pessoas} />
        </TabsContent>
        <TabsContent value="funil" className="mt-4">
          <AbaFunil filtros={filtros} moeda={moeda} funis={funis} />
        </TabsContent>
        <TabsContent value="rastreador" className="mt-4">
          <AbaRastreador filtros={filtros} moeda={moeda} />
        </TabsContent>
        <TabsContent value="templates" className="mt-4">
          <AbaTemplates filtros={filtros} />
        </TabsContent>
        <TabsContent value="metas" className="mt-4">
          <AbaMetasEProdutos filtros={filtros} moeda={moeda} pessoas={pessoas} />
        </TabsContent>
        <TabsContent value="ia" className="mt-4">
          <AbaIA filtros={filtros} />
        </TabsContent>
        <TabsContent value="envio" className="mt-4">
          <AbaEnvioAgendado />
        </TabsContent>
      </Tabs>
    </div>
  );
}
