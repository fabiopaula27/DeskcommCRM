"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { randomId } from "@/lib/random-id";
import { FILTROS_RECEITA_OCULTOS, type FiltrosReceita } from "@/lib/prospecting/receita/filtros";
import { agendamentoReceitaSchema } from "@/lib/prospecting/receita/busca-schema";
import { mensagemDoErro } from "./_erro";

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

type Aba = "informacoes" | "filtros" | "agendamento" | "enriquecimento";
type FaixaOculta = (typeof FILTROS_RECEITA_OCULTOS)[number];

const SITUACOES: [FiltrosReceita["situacao"], string][] = [
  ["ATIVA", "Ativa"],
  ["SUSPENSA", "Suspensa"],
  ["INAPTA", "Inapta"],
  ["BAIXADA", "Baixada"],
  ["NULA", "Nula"],
];
const PORTES: [NonNullable<FiltrosReceita["porte"]>, string][] = [
  ["ME", "Microempresa (ME)"],
  ["EPP", "Empresa de pequeno porte (EPP)"],
  ["DEMAIS", "Demais"],
];
const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const FUSOS = [
  "America/Sao_Paulo",
  "America/Manaus",
  "America/Cuiaba",
  "America/Belem",
  "America/Fortaleza",
  "America/Recife",
  "America/Rio_Branco",
  "America/Noronha",
];
const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");

type Agendamento = {
  limite_diario: number;
  intervalo_segundos: number;
  hora_inicio: string;
  hora_fim: string;
  fuso: string;
  dias: number[];
  semanas: number;
};

type Amostra = { cnpj: string; razao_social: string | null; nome_fantasia?: string | null; uf?: string | null };

/** `limite_diario × dias marcados × semanas` — teto, não promessa: a Receita pode ter menos. */
export function estimativaDeEmpresas(a: Pick<Agendamento, "limite_diario" | "dias" | "semanas">) {
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  return n(a.limite_diario) * a.dias.length * n(a.semanas);
}

const oculto = (campo: FaixaOculta) => (FILTROS_RECEITA_OCULTOS as readonly string[]).includes(campo);

type Municipio = { codigo: number; nome: string; uf: string };
type Cnae = { codigo: number; descricao: string };
const MAX_SUGESTOES = 50;

/** Minúsculas sem acento: "São" casa com "SAO". */
const semAcento = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Chips removíveis, com o mesmo visual da lista de valores. */
function Chips({ itens, onRemover }: { itens: { chave: number; rotulo: string }[]; onRemover: (c: number) => void }) {
  const t = useT();
  if (itens.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-1">
      {itens.map((i) => (
        <li key={i.chave}>
          <button
            type="button"
            className="rounded-md border bg-muted/30 px-2 py-0.5 text-xs"
            onClick={() => onRemover(i.chave)}
            aria-label={`${t("Remover")} ${i.rotulo}`}
          >
            {i.rotulo} ×
          </button>
        </li>
      ))}
    </ul>
  );
}

function Sugestoes({ itens, onEscolher }: { itens: { chave: number; rotulo: string }[]; onEscolher: (c: number) => void }) {
  if (itens.length === 0) return null;
  return (
    <ul className="mt-1 max-h-48 overflow-y-auto rounded-md border">
      {itens.map((i) => (
        <li key={i.chave}>
          <button
            type="button"
            className="w-full px-3 py-1.5 text-left text-sm hover:bg-muted/50"
            onClick={() => onEscolher(i.chave)}
          >
            {i.rotulo}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Cidades das UFs marcadas, escolhidas pelo nome. Guarda o código da Receita (não IBGE). */
function CampoCidades({
  ufs,
  valores,
  conhecidos,
  onConhecer,
  onChange,
}: {
  ufs: string[];
  valores: number[];
  conhecidos: Record<number, Municipio>;
  onConhecer: (m: Municipio[]) => void;
  onChange: (v: number[]) => void;
}) {
  const t = useT();
  const [lista, setLista] = useState<Municipio[]>([]);
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const chave = [...ufs].sort().join(",");
  useEffect(() => {
    if (!chave) return;
    let vivo = true;
    apiClient
      .get<{ data: Municipio[] }>(`/api/v1/prospecting/receita/municipios?uf=${encodeURIComponent(chave)}`)
      .then((r) => {
        if (!vivo) return;
        setErro(null);
        setLista(r.data);
        onConhecer(r.data);
      })
      .catch((e) => {
        if (vivo) setErro(mensagemDoErro(e, t("Não foi possível carregar as cidades. Confira a conexão e tente de novo.")));
      });
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recarrega só quando as UFs mudam
  }, [chave]);
  const busca = semAcento(texto.trim());
  const sugestoes = busca && chave
    ? lista
        .filter((m) => !valores.includes(m.codigo) && semAcento(m.nome).includes(busca))
        .slice(0, MAX_SUGESTOES)
    : [];
  const rotulo = (c: number) => (conhecidos[c] ? `${conhecidos[c].nome} — ${conhecidos[c].uf}` : String(c));
  return (
    <div>
      <Label htmlFor="receita-municipio">{t("Cidades")}</Label>
      <Input
        id="receita-municipio"
        className="mt-1"
        value={texto}
        disabled={!chave}
        placeholder={chave ? t("Digite o nome da cidade") : undefined}
        onChange={(e) => setTexto(e.target.value)}
      />
      <p className="mt-1 text-xs text-muted-foreground">
        {t("Opcional. Escolha um ou mais estados acima para listar as cidades.")}
      </p>
      {erro && <p className="mt-1 text-xs text-destructive">{erro}</p>}
      <Sugestoes
        itens={sugestoes.map((m) => ({ chave: m.codigo, rotulo: `${m.nome} — ${m.uf}` }))}
        onEscolher={(c) => {
          onChange([...valores, c]);
          setTexto("");
        }}
      />
      <Chips
        itens={valores.map((c) => ({ chave: c, rotulo: rotulo(c) }))}
        onRemover={(c) => onChange(valores.filter((x) => x !== c))}
      />
    </div>
  );
}

/** CNAE pela descrição: busca na API (debounce de 300 ms), clique adiciona. */
function CampoCnae({
  valores,
  conhecidos,
  onConhecer,
  onChange,
}: {
  valores: number[];
  conhecidos: Record<number, Cnae>;
  onConhecer: (c: Cnae[]) => void;
  onChange: (v: number[]) => void;
}) {
  const t = useT();
  const [texto, setTexto] = useState("");
  const [resultados, setResultados] = useState<Cnae[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    const q = texto.trim();
    if (!q) return;
    let vivo = true;
    const id = setTimeout(() => {
      apiClient
        .get<{ data: Cnae[] }>(`/api/v1/prospecting/receita/cnaes?q=${encodeURIComponent(q)}`)
        .then((r) => {
          if (!vivo) return;
          setErro(null);
          setResultados(r.data);
          onConhecer(r.data);
        })
        .catch((e) => {
          if (vivo) setErro(mensagemDoErro(e, t("Não foi possível buscar CNAEs. Confira a conexão e tente de novo.")));
        });
    }, 300);
    return () => {
      vivo = false;
      clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- busca só quando o texto muda
  }, [texto]);
  const rotulo = (c: number) => (conhecidos[c] ? `${c} — ${conhecidos[c].descricao}` : String(c));
  return (
    <div>
      <Label htmlFor="receita-cnae">{t("CNAEs")}</Label>
      <Input
        id="receita-cnae"
        className="mt-1"
        value={texto}
        placeholder={t("Busque pela atividade, ex.: padaria")}
        onChange={(e) => setTexto(e.target.value)}
      />
      <p className="mt-1 text-xs text-muted-foreground">{t("Escolha uma ou mais atividades na lista.")}</p>
      {erro && <p className="mt-1 text-xs text-destructive">{erro}</p>}
      <Sugestoes
        itens={(texto.trim() ? resultados : [])
          .filter((c) => !valores.includes(c.codigo))
          .map((c) => ({ chave: c.codigo, rotulo: `${c.codigo} — ${c.descricao}` }))}
        onEscolher={(c) => {
          onChange([...valores, c]);
          setTexto("");
        }}
      />
      <Chips
        itens={valores.map((c) => ({ chave: c, rotulo: rotulo(c) }))}
        onRemover={(c) => onChange(valores.filter((x) => x !== c))}
      />
    </div>
  );
}

/** Filtro de faixa (mín./máx.) que a API ainda não aceita: existe aqui, some da tela enquanto oculto. */
function CampoFaixa({
  campo,
  rotulo,
  filtros,
  onChange,
}: {
  campo: FaixaOculta;
  rotulo: string;
  filtros: FiltrosReceita;
  onChange: (f: FiltrosReceita) => void;
}) {
  const t = useT();
  if (oculto(campo)) return null;
  const min = `${campo}_min` as const;
  const max = `${campo}_max` as const;
  const valor = (v: string) => (v === "" ? undefined : Number(v));
  return (
    <fieldset className="grid grid-cols-2 gap-2">
      <legend className="mb-1 text-sm font-medium">{rotulo}</legend>
      <Input
        aria-label={`${rotulo} — ${t("mínimo")}`}
        type="number"
        value={filtros[min] ?? ""}
        onChange={(e) => onChange({ ...filtros, [min]: valor(e.target.value) })}
      />
      <Input
        aria-label={`${rotulo} — ${t("máximo")}`}
        type="number"
        value={filtros[max] ?? ""}
        onChange={(e) => onChange({ ...filtros, [max]: valor(e.target.value) })}
      />
    </fieldset>
  );
}

function Caixa({
  rotulo,
  checked,
  onChange,
  dica,
}: {
  rotulo: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  dica?: string;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-1"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {rotulo}
        {dica && <span className="block text-xs text-muted-foreground">{dica}</span>}
      </span>
    </label>
  );
}

export function NovaBuscaReceita({
  configurado,
  onConfigurar,
  onCriada,
}: {
  configurado: boolean;
  onConfigurar: () => void;
  onCriada: (campaignId: string) => void;
}) {
  const t = useT();
  const [aba, setAba] = useState<Aba>("informacoes");
  const [nome, setNome] = useState("");
  const [nicho, setNicho] = useState("");
  const [blacklist, setBlacklist] = useState("");
  const [filtros, setFiltros] = useState<FiltrosReceita>({
    cnae: [],
    incluir_secundarios: false,
    uf: [],
    municipio: [],
    situacao: "ATIVA",
  });
  const [agendamento, setAgendamento] = useState<Agendamento>({
    limite_diario: 100,
    intervalo_segundos: 600,
    hora_inicio: "08:00",
    hora_fim: "18:00",
    fuso: "America/Sao_Paulo",
    dias: [1, 2, 3, 4, 5],
    semanas: 4,
  });
  const [enriquecimento, setEnriquecimento] = useState({
    dados_socios: true,
    apenas_socio_admin: true,
    verificar_whatsapp: true,
    permitir_duplicados: false,
  });
  const [cidadesConhecidas, setCidadesConhecidas] = useState<Record<number, Municipio>>({});
  const [cnaesConhecidos, setCnaesConhecidos] = useState<Record<number, Cnae>>({});
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [previa, setPrevia] = useState<{ amostra: Amostra[]; tem_mais: boolean } | null>(null);
  const tentativa = useRef<{ fingerprint: string; id: string } | null>(null);

  if (!configurado) {
    return (
      <Card className="p-5">
        <h2 className="text-lg font-semibold">{t("Nova busca na Receita")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Conecte o Sistema Receita para buscar empresas por CNAE, estado e cidade.")}
        </p>
        <Button className="mt-4 w-full" onClick={onConfigurar}>
          {t("Configurar integração")}
        </Button>
      </Card>
    );
  }

  const validacao = agendamentoReceitaSchema.safeParse(agendamento);
  const errosDoAgendamento: Record<string, string> = {};
  if (!validacao.success) {
    for (const issue of validacao.error.issues) {
      const campo = String(issue.path[0] ?? "");
      errosDoAgendamento[campo] ??= issue.message;
    }
  }
  const cnpjsDaBlacklist = blacklist.split(/[\s,;]+/).filter(Boolean);
  const blacklistInvalida = cnpjsDaBlacklist.filter((c) => c.replace(/\D/g, "").length !== 14);
  // Pelo menos um CNAE E um estado, na prévia e no salvar: sem isso a busca puxaria
  // o país inteiro, sem foco.
  const filtrosFocados = filtros.cnae.length > 0 && filtros.uf.length > 0;
  const podeSalvar =
    nome.trim().length >= 2 &&
    filtrosFocados &&
    validacao.success &&
    blacklistInvalida.length === 0 &&
    !busy;
  const estimativa = estimativaDeEmpresas(agendamento);

  async function preVisualizar() {
    setBusy(true);
    setErro(null);
    try {
      const r = await apiClient.post<{ data: { amostra: Amostra[]; tem_mais: boolean } }>(
        "/api/v1/prospecting/receita/previa",
        { filtros },
      );
      setPrevia(r.data);
    } catch (e) {
      setErro(mensagemDoErro(e, t("Não foi possível pré-visualizar. Confira a conexão e tente de novo.")));
    } finally {
      setBusy(false);
    }
  }

  async function salvar() {
    if (!podeSalvar) return;
    const corpo = {
      name: nome.trim(),
      niche: (nicho.trim() || nome.trim()).slice(0, 120),
      blacklist_cnpjs: cnpjsDaBlacklist,
      filtros,
      agendamento,
      enriquecimento,
    };
    // A mesma tentativa (mesmo conteúdo) reaproveita a chave: clique duplo não cria duas buscas.
    const fingerprint = JSON.stringify(corpo);
    if (tentativa.current?.fingerprint !== fingerprint) {
      tentativa.current = { fingerprint, id: randomId() };
    }
    setBusy(true);
    setErro(null);
    try {
      const r = await apiClient.post<{ data: { campaign_id: string } }>(
        "/api/v1/prospecting/receita",
        corpo,
        { idempotencyKey: tentativa.current.id },
      );
      tentativa.current = null;
      onCriada(r.data.campaign_id);
    } catch (e) {
      setErro(mensagemDoErro(e, t("Não foi possível salvar a busca. Confira a conexão e tente de novo.")));
    } finally {
      setBusy(false);
    }
  }

  const abas: [Aba, string][] = [
    ["informacoes", t("Informações")],
    ["filtros", t("Filtros")],
    ["agendamento", t("Agendamento")],
    ["enriquecimento", t("Enriquecimento")],
  ];
  const setAg = <K extends keyof Agendamento>(k: K, v: Agendamento[K]) =>
    setAgendamento((a) => ({ ...a, [k]: v }));

  return (
    <Card className="p-5">
      <h2 className="text-lg font-semibold">{t("Nova busca na Receita")}</h2>
      <div
        role="tablist"
        aria-label={t("Etapas da busca")}
        className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 text-sm"
      >
        {abas.map(([id, rotulo]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={aba === id}
            onClick={() => setAba(id)}
            className={`rounded-md px-2 py-1.5 ${aba === id ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
          >
            {rotulo}
          </button>
        ))}
      </div>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        {aba === "informacoes" && (
          <div role="tabpanel" className="space-y-4">
            <div>
              <Label htmlFor="receita-nome">{t("Nome da busca")}</Label>
              <Input
                id="receita-nome"
                className="mt-1"
                value={nome}
                maxLength={120}
                onChange={(e) => setNome(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="receita-nicho">{t("Segmento")}</Label>
              <Input
                id="receita-nicho"
                className="mt-1"
                value={nicho}
                maxLength={120}
                placeholder={t("Opcional — usa o nome da busca")}
                onChange={(e) => setNicho(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="receita-fonte">{t("Tipo de fonte")}</Label>
              <Input id="receita-fonte" className="mt-1" value={t("Receita Federal")} disabled readOnly />
            </div>
            <div>
              <Label htmlFor="receita-blacklist">{t("CNPJs que não entram (opcional)")}</Label>
              <Textarea
                id="receita-blacklist"
                className="mt-1"
                rows={3}
                value={blacklist}
                placeholder={t("Um por linha")}
                onChange={(e) => setBlacklist(e.target.value)}
              />
              {blacklistInvalida.length > 0 && (
                <p className="mt-1 text-xs text-destructive">
                  {t("CNPJ precisa de 14 dígitos")}: {blacklistInvalida.slice(0, 3).join(", ")}
                </p>
              )}
            </div>
          </div>
        )}

        {aba === "filtros" && (
          <div role="tabpanel" className="space-y-4">
            <CampoCnae
              valores={filtros.cnae}
              conhecidos={cnaesConhecidos}
              onConhecer={(l) => setCnaesConhecidos((k) => ({ ...k, ...Object.fromEntries(l.map((c) => [c.codigo, c])) }))}
              onChange={(v) => setFiltros((f) => ({ ...f, cnae: v }))}
            />
            <Caixa
              rotulo={t("Incluir CNAEs secundários")}
              checked={filtros.incluir_secundarios}
              onChange={(v) => setFiltros((f) => ({ ...f, incluir_secundarios: v }))}
            />
            <fieldset>
              <legend className="text-sm font-medium">{t("Estados (UF)")}</legend>
              <div className="mt-2 grid grid-cols-6 gap-1 sm:grid-cols-9">
                {UFS.map((uf) => (
                  <label key={uf} className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={filtros.uf.includes(uf)}
                      onChange={(e) =>
                        setFiltros((f) => ({
                          ...f,
                          uf: e.target.checked ? [...f.uf, uf] : f.uf.filter((x) => x !== uf),
                          // Desmarcar a UF tira as cidades dela.
                          municipio: e.target.checked
                            ? f.municipio
                            : f.municipio.filter((c) => cidadesConhecidas[c]?.uf !== uf),
                        }))
                      }
                    />
                    {uf}
                  </label>
                ))}
              </div>
            </fieldset>
            <CampoCidades
              ufs={filtros.uf}
              valores={filtros.municipio}
              conhecidos={cidadesConhecidas}
              onConhecer={(l) =>
                setCidadesConhecidas((k) => ({ ...k, ...Object.fromEntries(l.map((m) => [m.codigo, m])) }))
              }
              onChange={(v) => setFiltros((f) => ({ ...f, municipio: v }))}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="receita-situacao">{t("Situação cadastral")}</Label>
                <select
                  id="receita-situacao"
                  className={`${selectClass} mt-1`}
                  value={filtros.situacao}
                  onChange={(e) =>
                    setFiltros((f) => ({ ...f, situacao: e.target.value as FiltrosReceita["situacao"] }))
                  }
                >
                  {SITUACOES.map(([v, r]) => (
                    <option key={v} value={v}>
                      {t(r)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="receita-porte">{t("Porte")}</Label>
                <select
                  id="receita-porte"
                  className={`${selectClass} mt-1`}
                  value={filtros.porte ?? ""}
                  onChange={(e) =>
                    setFiltros((f) => ({
                      ...f,
                      porte: (e.target.value || undefined) as FiltrosReceita["porte"],
                    }))
                  }
                >
                  <option value="">{t("Qualquer porte")}</option>
                  {PORTES.map(([v, r]) => (
                    <option key={v} value={v}>
                      {t(r)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="receita-matriz">{t("Matriz ou filial")}</Label>
                <select
                  id="receita-matriz"
                  className={`${selectClass} mt-1`}
                  value={filtros.matriz_filial ?? ""}
                  onChange={(e) =>
                    setFiltros((f) => ({
                      ...f,
                      matriz_filial: (e.target.value || undefined) as FiltrosReceita["matriz_filial"],
                    }))
                  }
                >
                  <option value="">{t("Ambas")}</option>
                  <option value="MATRIZ">{t("Matriz")}</option>
                  <option value="FILIAL">{t("Filial")}</option>
                </select>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Caixa
                rotulo={t("Apenas Simples Nacional")}
                checked={filtros.simples === true}
                onChange={(v) => setFiltros((f) => ({ ...f, simples: v || undefined }))}
              />
              <Caixa
                rotulo={t("Apenas MEI")}
                checked={filtros.mei === true}
                onChange={(v) => setFiltros((f) => ({ ...f, mei: v || undefined }))}
              />
              <Caixa
                rotulo={t("Tem e-mail")}
                checked={filtros.tem_email === true}
                onChange={(v) => setFiltros((f) => ({ ...f, tem_email: v || undefined }))}
              />
              <Caixa
                rotulo={t("Tem telefone")}
                checked={filtros.tem_telefone === true}
                onChange={(v) => setFiltros((f) => ({ ...f, tem_telefone: v || undefined }))}
              />
            </div>
            <CampoFaixa campo="capital_social" rotulo={t("Capital social (centavos)")} filtros={filtros} onChange={setFiltros} />
            <CampoFaixa campo="idade" rotulo={t("Idade da empresa (anos)")} filtros={filtros} onChange={setFiltros} />
            <CampoFaixa campo="score" rotulo={t("Score")} filtros={filtros} onChange={setFiltros} />
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={busy || !filtrosFocados}
              onClick={() => void preVisualizar()}
            >
              {t("Pré-visualizar (amostra + contagem)")}
            </Button>
            {previa && (
              <div className="rounded-lg border bg-muted/30 p-3 text-xs">
                <p className="font-medium">
                  {previa.amostra.length === 0
                    ? t("Nenhuma empresa com esses filtros.")
                    : previa.tem_mais
                      ? `${previa.amostra.length} ${t("empresas de amostra — há mais. A Receita não informa o total.")}`
                      : `${previa.amostra.length} ${t("empresas encontradas.")}`}
                </p>
                <ul className="mt-2 space-y-1">
                  {previa.amostra.map((e) => (
                    <li key={e.cnpj}>
                      {e.cnpj} · {e.nome_fantasia || e.razao_social || "—"}
                      {e.uf ? ` · ${e.uf}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {aba === "agendamento" && (
          <div role="tabpanel" className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="receita-limite">{t("Limite diário de empresas")}</Label>
                <Input
                  id="receita-limite"
                  type="number"
                  min={1}
                  max={1000}
                  className="mt-1"
                  value={Number.isFinite(agendamento.limite_diario) ? agendamento.limite_diario : ""}
                  onChange={(e) => setAg("limite_diario", e.target.valueAsNumber)}
                />
                {errosDoAgendamento.limite_diario && (
                  <p className="mt-1 text-xs text-destructive">{t("Entre 1 e 1000.")}</p>
                )}
              </div>
              <div>
                <Label htmlFor="receita-intervalo">{t("Intervalo (segundos)")}</Label>
                <Input
                  id="receita-intervalo"
                  type="number"
                  min={0}
                  className="mt-1"
                  value={Number.isFinite(agendamento.intervalo_segundos) ? agendamento.intervalo_segundos : ""}
                  onChange={(e) => setAg("intervalo_segundos", e.target.valueAsNumber)}
                />
                {errosDoAgendamento.intervalo_segundos && (
                  <p className="mt-1 text-xs text-destructive">{t("Informe 0 ou mais.")}</p>
                )}
              </div>
              <div>
                <Label htmlFor="receita-inicio">{t("Hora de início")}</Label>
                <Input
                  id="receita-inicio"
                  type="time"
                  className="mt-1"
                  value={agendamento.hora_inicio}
                  onChange={(e) => setAg("hora_inicio", e.target.value)}
                />
                {errosDoAgendamento.hora_inicio && (
                  <p className="mt-1 text-xs text-destructive">{t(errosDoAgendamento.hora_inicio)}</p>
                )}
              </div>
              <div>
                <Label htmlFor="receita-fim">{t("Hora de término")}</Label>
                <Input
                  id="receita-fim"
                  type="time"
                  className="mt-1"
                  value={agendamento.hora_fim}
                  onChange={(e) => setAg("hora_fim", e.target.value)}
                />
                {errosDoAgendamento.hora_fim && (
                  <p className="mt-1 text-xs text-destructive">{t(errosDoAgendamento.hora_fim)}</p>
                )}
              </div>
              <div>
                <Label htmlFor="receita-fuso">{t("Fuso horário")}</Label>
                <select
                  id="receita-fuso"
                  className={`${selectClass} mt-1`}
                  value={agendamento.fuso}
                  onChange={(e) => setAg("fuso", e.target.value)}
                >
                  {FUSOS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="receita-semanas">{t("Duração (semanas)")}</Label>
                <Input
                  id="receita-semanas"
                  type="number"
                  min={1}
                  max={12}
                  className="mt-1"
                  value={Number.isFinite(agendamento.semanas) ? agendamento.semanas : ""}
                  onChange={(e) => setAg("semanas", e.target.valueAsNumber)}
                />
                {errosDoAgendamento.semanas && (
                  <p className="mt-1 text-xs text-destructive">{t("Entre 1 e 12 semanas.")}</p>
                )}
              </div>
            </div>
            <fieldset>
              <legend className="text-sm font-medium">{t("Dias da semana")}</legend>
              <div className="mt-2 flex flex-wrap gap-3">
                {DIAS.map((rotulo, dia) => (
                  <label key={rotulo} className="flex items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      checked={agendamento.dias.includes(dia)}
                      onChange={(e) =>
                        setAg(
                          "dias",
                          e.target.checked
                            ? [...agendamento.dias, dia].sort()
                            : agendamento.dias.filter((d) => d !== dia),
                        )
                      }
                    />
                    {t(rotulo)}
                  </label>
                ))}
              </div>
              {errosDoAgendamento.dias && (
                <p className="mt-1 text-xs text-destructive">{t("Marque ao menos um dia.")}</p>
              )}
            </fieldset>
            <p className="rounded-lg border bg-muted/30 p-3 text-sm">
              <span className="font-medium">{`~${estimativa.toLocaleString("pt-BR")} ${t("empresas")}`}</span>
              <span className="block text-xs text-muted-foreground">
                {t("Limite diário × dias marcados × semanas. A Receita pode ter menos empresas que isso.")}
              </span>
            </p>
          </div>
        )}

        {aba === "enriquecimento" && (
          <div role="tabpanel" className="space-y-3">
            <Caixa
              rotulo={t("Dados da empresa e sócios")}
              checked={enriquecimento.dados_socios}
              onChange={(v) =>
                setEnriquecimento((x) => ({
                  ...x,
                  dados_socios: v,
                  apenas_socio_admin: v ? x.apenas_socio_admin : false,
                }))
              }
            />
            <Caixa
              rotulo={t("Apenas sócio administrador")}
              checked={enriquecimento.apenas_socio_admin}
              onChange={(v) =>
                setEnriquecimento((x) => ({ ...x, apenas_socio_admin: v, dados_socios: v || x.dados_socios }))
              }
            />
            <Caixa
              rotulo={t("Verificar WhatsApp")}
              checked={enriquecimento.verificar_whatsapp}
              onChange={(v) => setEnriquecimento((x) => ({ ...x, verificar_whatsapp: v }))}
              dica={t("Confere o telefone pela conexão escolhida antes de abordar.")}
            />
            <Caixa
              rotulo={t("Permitir duplicados entre buscas")}
              checked={enriquecimento.permitir_duplicados}
              onChange={(v) => setEnriquecimento((x) => ({ ...x, permitir_duplicados: v }))}
              dica={t("Desligado: cada CNPJ entra uma vez só na organização.")}
            />
          </div>
        )}

        {erro && (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={!podeSalvar}>
          {busy ? t("Salvando…") : t("Salvar busca")}
        </Button>
        {!podeSalvar && !busy && (
          <p className="text-xs text-muted-foreground">
            {t("Para salvar: nome da busca, ao menos um CNAE e um estado.")}
          </p>
        )}
      </form>
    </Card>
  );
}
