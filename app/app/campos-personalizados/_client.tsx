"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { updatePipelineConfig } from "@/app/actions/settings/updatePipelineConfig";
import {
  OpcoesDaLista,
  TIPOS_DE_CAMPO,
  comEtapa,
  comGatilho,
  escreveMostrarQuando,
  normalizaMostrarQuando,
  normalizaObrigatorioEm,
  tipoTemOpcoes,
  type EtapaDoFunil,
} from "@/app/app/settings/tenant/pipelines/_client";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { irAoDesafioDeMfa } from "@/lib/auth/ir-ao-desafio-de-mfa";
import {
  chaveDoNome,
  excluirCampo,
  linhasDoFunil,
  salvarCampo,
  type CampoDoFormulario,
  type LinhaDeCampo,
  type PertenceA,
} from "@/lib/leads/campos-personalizados";
import { rotuloDoTipo } from "@/lib/schemas/rotulos-do-campo";
import type { CustomFieldDef } from "@/lib/schemas/settings";
import { Plus, Trash } from "@/lib/ui/icons";

export type FunilDosCampos = { id: string; name: string; fields: CustomFieldDef[] };
export type EtapaDosCampos = EtapaDoFunil & { pipeline_id: string };

const TODOS = "__todos__";
const SEM_CONDICAO = "__sem_condicao__";

type Rascunho = {
  pipelineId: string;
  /** null = criando; senão, a key imutável do campo editado. */
  chaveOriginal: string | null;
  campo: CampoDoFormulario;
};

function rascunhoNovo(pipelineId: string): Rascunho {
  return {
    pipelineId,
    chaveOriginal: null,
    campo: { key: "", label: "", type: "text", pertenceA: "negocio" },
  };
}

function rascunhoDaLinha(linha: LinhaDeCampo): Rascunho {
  const base = (linha.negocio ?? linha.contato)!;
  const { escopo: _escopo, ...semEscopo } = base;
  return {
    pipelineId: linha.pipelineId,
    chaveOriginal: linha.key,
    campo: { ...semEscopo, pertenceA: linha.pertenceA },
  };
}

export function CamposPersonalizadosClient({
  funis: funisIniciais,
  etapas,
  canEdit,
}: {
  funis: FunilDosCampos[];
  etapas: EtapaDosCampos[];
  canEdit: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [funis, setFunis] = useState(funisIniciais);
  const [filtro, setFiltro] = useState<string>(TODOS);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [csv, setCsv] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [excluindo, setExcluindo] = useState<LinhaDeCampo | null>(null);
  const [pendente, iniciar] = useTransition();

  const linhas = useMemo(
    () =>
      funis
        .filter((f) => filtro === TODOS || f.id === filtro)
        .flatMap((f) => linhasDoFunil(f.id, f.fields)),
    [funis, filtro],
  );
  const nomeDoFunil = (id: string) => funis.find((f) => f.id === id)?.name ?? "";

  function rotuloDePertence(p: PertenceA): string {
    if (p === "ambos") return t("Ambos");
    if (p === "contato") return t("Contato");
    return t("Negócio");
  }

  function mensagemDaAction(codigo: string): string {
    if (codigo === "forbidden_role" || codigo === "forbidden") {
      return t("Você não tem permissão para editar os campos deste funil.");
    }
    if (codigo === "mfa_required") return t("Confirme a verificação em duas etapas para salvar.");
    if (codigo === "validation_failed") return t("Algum valor do campo não é válido. Revise e tente de novo.");
    return `${t("Não foi possível salvar o campo.")} (${codigo})`;
  }

  /** Grava `fields` inteiro do funil; devolve se deu certo. */
  async function gravar(pipelineId: string, fields: CustomFieldDef[]): Promise<string | null> {
    const r = await updatePipelineConfig(pipelineId, { fields });
    if (!r.ok) {
      if (r.error === "mfa_required") irAoDesafioDeMfa();
      return mensagemDaAction(r.error);
    }
    setFunis((atual) => atual.map((f) => (f.id === pipelineId ? { ...f, fields } : f)));
    router.refresh();
    return null;
  }

  function abrirNovo() {
    setErro(null);
    setCsv("");
    setRascunho(rascunhoNovo(filtro !== TODOS ? filtro : (funis[0]?.id ?? "")));
  }

  function mudarCampo(mudanca: Partial<CampoDoFormulario>) {
    setRascunho((r) => (r ? { ...r, campo: { ...r.campo, ...mudanca } } : r));
  }

  function salvar() {
    if (!rascunho) return;
    const label = rascunho.campo.label.trim();
    if (label.length === 0) {
      setErro(t("Dê um nome ao campo."));
      return;
    }
    const funil = funis.find((f) => f.id === rascunho.pipelineId);
    if (!funil) {
      setErro(t("Escolha um funil."));
      return;
    }
    const campo: CampoDoFormulario = {
      ...rascunho.campo,
      label,
      key: rascunho.chaveOriginal ?? chaveDoNome(label),
      obrigatorio_em: normalizaObrigatorioEm(rascunho.campo.obrigatorio_em),
      mostrar_quando: normalizaMostrarQuando(rascunho.campo.mostrar_quando),
    };
    if (!tipoTemOpcoes(campo.type)) delete campo.options;
    if (campo.obrigatorio_em === undefined) delete campo.obrigatorio_em;
    if (campo.mostrar_quando === undefined) delete campo.mostrar_quando;

    const r = salvarCampo(funil.fields, campo, rascunho.chaveOriginal);
    if (!r.ok) {
      setErro(
        r.erro === "teto"
          ? // Texto de MENSAGEM_DO_TETO_DE_CAMPOS_DO_NEGOCIO (a cerca de i18n exige literal);
            // o teste da tela prova que os dois continuam iguais.
            t("O funil aceita no máximo 50 campos do negócio. Os campos do contato não entram nesta conta.")
          : t("Já existe um campo com esse nome neste funil"),
      );
      return;
    }
    setErro(null);
    iniciar(async () => {
      const falha = await gravar(funil.id, r.campos);
      if (falha) {
        setErro(falha);
        return;
      }
      toast.success(t("Campo salvo."));
      setRascunho(null);
    });
  }

  function confirmarExclusao() {
    if (!excluindo) return;
    const funil = funis.find((f) => f.id === excluindo.pipelineId);
    if (!funil) return;
    iniciar(async () => {
      const falha = await gravar(funil.id, excluirCampo(funil.fields, excluindo.key));
      if (falha) {
        toast.error(falha);
        return;
      }
      toast.success(t("Campo excluído."));
      setExcluindo(null);
    });
  }

  const etapasDoRascunho = rascunho ? etapas.filter((e) => e.pipeline_id === rascunho.pipelineId) : [];
  const outrosCamposDoRascunho = rascunho
    ? linhasDoFunil(
        rascunho.pipelineId,
        funis.find((f) => f.id === rascunho.pipelineId)?.fields ?? [],
      ).filter((l) => l.key !== rascunho.chaveOriginal)
    : [];
  const c = rascunho?.campo;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select value={filtro} onValueChange={setFiltro}>
          <SelectTrigger className="w-64" aria-label={t("Filtrar por funil")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>{t("Todos os funis")}</SelectItem>
            {funis.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {f.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canEdit && funis.length > 0 && (
          <Button onClick={abrirNovo}>
            <Plus className="mr-1 h-4 w-4" />
            {t("Criar novo campo")}
          </Button>
        )}
      </div>

      {linhas.length === 0 ? (
        <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          {t("Nenhum campo personalizado ainda.")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t("Nome")}</th>
                <th className="px-3 py-2 font-medium">{t("Tipo")}</th>
                <th className="px-3 py-2 font-medium">{t("Funil")}</th>
                <th className="px-3 py-2 font-medium">{t("Pertence a")}</th>
                {canEdit && <th className="px-3 py-2" aria-label={t("Ações")} />}
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={`${l.pipelineId}:${l.key}`} className="border-t">
                  <td className="px-3 py-2 font-medium">
                    {canEdit ? (
                      <button
                        type="button"
                        className="text-left hover:underline"
                        onClick={() => {
                          setErro(null);
                          setCsv("");
                          setRascunho(rascunhoDaLinha(l));
                        }}
                      >
                        {l.label}
                      </button>
                    ) : (
                      l.label
                    )}
                  </td>
                  <td className="px-3 py-2">{rotuloDoTipo(l.type, t)}</td>
                  <td className="px-3 py-2">{nomeDoFunil(l.pipelineId)}</td>
                  <td className="px-3 py-2">{rotuloDePertence(l.pertenceA)}</td>
                  {canEdit && (
                    <td className="px-3 py-2 text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`${t("Excluir")} ${l.label}`}
                        onClick={() => setExcluindo(l)}
                      >
                        <Trash className="h-4 w-4" />
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={rascunho !== null} onOpenChange={(aberto) => !aberto && setRascunho(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {rascunho?.chaveOriginal ? t("Editar campo") : t("Criar novo campo")}
            </DialogTitle>
            <DialogDescription>
              {t("O campo aparece no negócio, na ficha do contato ou nos dois.")}
            </DialogDescription>
          </DialogHeader>
          {rascunho && c && (
            <div className="grid gap-4">
              <div className="grid gap-1">
                <Label>{t("Funil")}</Label>
                <Select
                  value={rascunho.pipelineId}
                  disabled={rascunho.chaveOriginal !== null}
                  onValueChange={(pipelineId) =>
                    // As etapas e a condição pertenciam ao funil anterior.
                    setRascunho((r) =>
                      r
                        ? {
                            ...r,
                            pipelineId,
                            campo: {
                              ...r.campo,
                              obrigatorio_em: normalizaObrigatorioEm({
                                ...r.campo.obrigatorio_em,
                                etapas: [],
                              }),
                              mostrar_quando: undefined,
                            },
                          }
                        : r,
                    )
                  }
                >
                  <SelectTrigger aria-label={t("Funil")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {funis.map((f) => (
                      <SelectItem key={f.id} value={f.id}>
                        {f.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-1">
                <Label htmlFor="campo-nome">{t("Nome")}</Label>
                <Input
                  id="campo-nome"
                  value={c.label}
                  onChange={(ev) => mudarCampo({ label: ev.target.value })}
                />
              </div>

              <div className="grid gap-1">
                <Label>{t("Tipo")}</Label>
                <Select
                  value={c.type}
                  onValueChange={(type) => mudarCampo({ type: type as CustomFieldDef["type"] })}
                >
                  <SelectTrigger aria-label={t("Tipo")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIPOS_DE_CAMPO.map((tipo) => (
                      <SelectItem key={tipo} value={tipo}>
                        {rotuloDoTipo(tipo, t)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-1">
                <Label>{t("Este campo pertence a")}</Label>
                <Select
                  value={c.pertenceA}
                  onValueChange={(p) => mudarCampo({ pertenceA: p as PertenceA })}
                >
                  <SelectTrigger aria-label={t("Este campo pertence a")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="negocio">{t("Negócio")}</SelectItem>
                    <SelectItem value="contato">{t("Contato")}</SelectItem>
                    <SelectItem value="ambos">{t("Ambos")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {tipoTemOpcoes(c.type) && (
                <div className="grid gap-1">
                  <Label>{t("Opções")}</Label>
                  <OpcoesDaLista
                    campo={{ ...c, key: c.key || chaveDoNome(c.label || "campo") }}
                    indice={1}
                    csv={csv}
                    aoMudarCsv={setCsv}
                    aoMudarOpcoes={(options) => mudarCampo({ options })}
                  />
                </div>
              )}

              <div className="grid gap-1">
                <p className="text-sm font-medium">{t("Exigir o preenchimento:")}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  {etapasDoRascunho.map((e) => (
                    <label key={e.id} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        aria-label={`${t("Exigir em")} ${e.name}`}
                        checked={c.obrigatorio_em?.etapas?.includes(e.id) ?? false}
                        onChange={(ev) =>
                          mudarCampo({
                            obrigatorio_em: comEtapa(c.obrigatorio_em, e.id, ev.target.checked),
                          })
                        }
                      />
                      {e.name}
                      {e.is_archived ? ` (${t("arquivada")})` : ""}
                    </label>
                  ))}
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={c.obrigatorio_em?.ao_ganhar === true}
                      onChange={(ev) =>
                        mudarCampo({
                          obrigatorio_em: comGatilho(c.obrigatorio_em, "ao_ganhar", ev.target.checked),
                        })
                      }
                    />
                    {t("Ao ganhar")}
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={c.obrigatorio_em?.ao_perder === true}
                      onChange={(ev) =>
                        mudarCampo({
                          obrigatorio_em: comGatilho(c.obrigatorio_em, "ao_perder", ev.target.checked),
                        })
                      }
                    />
                    {t("Ao perder")}
                  </label>
                </div>
              </div>

              <div className="grid gap-1">
                <p className="text-sm font-medium">{t("Mostrar só quando:")}</p>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Select
                    value={c.mostrar_quando?.campo || SEM_CONDICAO}
                    onValueChange={(campo) =>
                      mudarCampo({
                        mostrar_quando:
                          campo === SEM_CONDICAO
                            ? undefined
                            : escreveMostrarQuando(c.mostrar_quando, { campo }),
                      })
                    }
                  >
                    <SelectTrigger className="w-48" aria-label={t("Campo da condição")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SEM_CONDICAO}>{t("Sempre mostrar")}</SelectItem>
                      {outrosCamposDoRascunho.map((o) => (
                        <SelectItem key={o.key} value={o.key}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {c.mostrar_quando?.campo && (
                    <Input
                      className="w-48"
                      aria-label={t("Valor da condição")}
                      placeholder={t("Valor da condição")}
                      value={c.mostrar_quando.valor === undefined ? "" : String(c.mostrar_quando.valor)}
                      onChange={(ev) =>
                        mudarCampo({
                          // Sem operador, escreveMostrarQuando mantém o gravado (ou "igual" na nova).
                          mostrar_quando: escreveMostrarQuando(c.mostrar_quando, {
                            valor: ev.target.value,
                          }),
                        })
                      }
                    />
                  )}
                </div>
              </div>

              {erro && (
                <p role="alert" className="text-sm text-destructive">
                  {erro}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRascunho(null)} disabled={pendente}>
              {t("Cancelar")}
            </Button>
            <Button onClick={salvar} disabled={pendente}>
              {t("Salvar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={excluindo !== null} onOpenChange={(aberto) => !aberto && setExcluindo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{excluindo?.label}</DialogTitle>
            <DialogDescription>
              {t("Excluir o campo? Os valores já preenchidos continuam guardados.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExcluindo(null)} disabled={pendente}>
              {t("Cancelar")}
            </Button>
            <Button variant="destructive" onClick={confirmarExclusao} disabled={pendente}>
              {t("Excluir")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
