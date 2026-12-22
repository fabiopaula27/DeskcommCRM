"use client";
/**
 * Editor do agente do sistema (spec 2026-12-17) e o histórico de execuções.
 *
 * O agente opera o CRM em silêncio — nunca envia mensagem. Leitura é de
 * manager+; gravar é de admin (`canEdit`), e a API revalida as duas coisas.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { CredentialPicker } from "@/app/app/ai/agents/[id]/_components/CredentialPicker";
import { ModelPicker, type Provider } from "@/app/app/ai/agents/[id]/_components/ModelPicker";
import type { CredentialRow } from "@/hooks/ai/useCredentials";
import { PROVEDORES, PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import { CHAVES_DE_PERMISSAO, type Permissoes } from "@/lib/agente-do-sistema/config";

export interface SystemAgentRow {
  id: string;
  name: string;
  enabled: boolean;
  instructions: string;
  credential_id: string | null;
  model: string | null;
  pipeline_ids: string[];
  permissions: Permissoes;
  read_media: boolean;
  daily_run_limit: number;
}

export interface PipelineLite {
  id: string;
  name: string;
}
/** O que a tela precisa de uma chave: o suficiente para o `CredentialPicker` mostrar o estado dela. */
export interface CredentialLite {
  id: string;
  label: string;
  provider: string;
  api_key_last4: string;
  validated_at: string | null;
  validation_error: string | null;
  is_active: boolean;
  created_at: string;
}

/** "Padrão da organização": nem empresa, nem modelo, nem chave — o turno usa o que a organização já escolheu. */
const EMPRESA_PADRAO = "__padrao__";

const SEM_A_ASSINATURA: readonly string[] = PROVEDORES.map((p) => p.id).filter(
  (id) => id !== PROVEDOR_POR_ASSINATURA,
);

/**
 * A empresa com que a tela abre. Não há coluna de provedor no agente do sistema:
 * ela é derivada — primeiro da chave gravada (a que o runtime de fato usa), depois
 * do prefixo `empresa/modelo` do modelo gravado, senão "Padrão da organização".
 * Só vale id que `PROVEDORES` conhece; o resto abriria o campo em branco.
 */
export function empresaInicial(
  credentialId: string | null,
  model: string | null,
  credentials: readonly { id: string; provider: string }[],
): string {
  const conhecidos = PROVEDORES.map((p) => p.id) as string[];
  const daChave = credentialId ? credentials.find((c) => c.id === credentialId)?.provider : undefined;
  if (daChave && conhecidos.includes(daChave)) return daChave;
  const prefixo = model?.includes("/") ? model.split("/")[0] : undefined;
  if (prefixo && conhecidos.includes(prefixo)) return prefixo;
  return EMPRESA_PADRAO;
}
export interface OtherAgentLite {
  id: string;
  name: string;
  pipeline_ids: string[];
}

type Chave = (typeof CHAVES_DE_PERMISSAO)[number];
type Traduzir = (s: string) => string;

/** Rótulos literais — `t()` com literal, para o guarda de i18n enxergar cada um. */
function rotuloDaPermissao(chave: Chave, t: Traduzir): string {
  switch (chave) {
    case "mover_etapa":
      return t("Mover de etapa no funil");
    case "etiquetas":
      return t("Pôr e tirar etiquetas");
    case "campos":
      return t("Preencher campos do lead");
    case "nota":
      return t("Escrever nota na linha do tempo");
    case "responsavel":
      return t("Trocar o responsável");
    case "tarefa":
      return t("Criar tarefa");
    case "central":
      return t("Abrir aviso na Central");
    case "ganho_perda":
      return t("Marcar como ganho ou perdido");
    case "avaliar":
      return t("Avaliar o atendimento");
  }
}

export function rotuloDoResultado(outcome: string, t: Traduzir): string {
  switch (outcome) {
    case "agiu":
      return t("Agiu");
    case "nada_a_fazer":
      return t("Nada a fazer");
    case "pulado:desligado":
      return t("Desligado");
    case "pulado:sem_lead":
      return t("Sem lead no funil");
    case "pulado:limite_diario":
      return t("Limite diário");
    case "pulado:orcamento":
      return t("Limite de gasto");
    case "pulado:mudanca_humana_recente":
      return t("Mudança recente de pessoa");
    case "avaliacao":
      return t("Avaliação");
    case "erro":
      return t("Erro");
    default:
      return outcome;
  }
}

interface FormProps {
  agent: SystemAgentRow;
  pipelines: PipelineLite[];
  credentials: CredentialLite[];
  /** Empresas que a instalação oferece (`idsDosProvedoresOferecidos`); sem isto, todas menos a assinatura. */
  provedoresOferecidos?: readonly string[];
  otherAgents: OtherAgentLite[];
  limiteAtingidoHoje: boolean;
  canEdit: boolean;
}

export function SystemAgentForm({
  agent,
  pipelines,
  credentials,
  provedoresOferecidos,
  otherAgents,
  limiteAtingidoHoje,
  canEdit,
}: FormProps) {
  const t = useT();
  const router = useRouter();
  const [name, setName] = React.useState(agent.name);
  const [enabled, setEnabled] = React.useState(agent.enabled);
  const [instructions, setInstructions] = React.useState(agent.instructions);
  const [credentialId, setCredentialId] = React.useState(agent.credential_id ?? "");
  const [model, setModel] = React.useState(agent.model ?? "");
  const [empresa, setEmpresa] = React.useState(() =>
    empresaInicial(agent.credential_id, agent.model, credentials),
  );
  const [pipelineIds, setPipelineIds] = React.useState<string[]>(agent.pipeline_ids);
  const [permissions, setPermissions] = React.useState<Permissoes>(agent.permissions);
  const [readMedia, setReadMedia] = React.useState(agent.read_media);
  const [limit, setLimit] = React.useState(String(agent.daily_run_limit));
  const [saving, setSaving] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  const limiteNumero = Number(limit);
  const limiteValido = Number.isInteger(limiteNumero) && limiteNumero >= 1 && limiteNumero <= 100000;

  const sobrepostos = otherAgents.filter(
    (o) => o.id !== agent.id && o.pipeline_ids.some((p) => pipelineIds.includes(p)),
  );

  // Empresa que a tela não soube derivar de uma config JÁ gravada: enquanto a
  // pessoa não mexer nela, o que está gravado segue valendo (nunca vira null calado).
  const [empresaTocada, setEmpresaTocada] = React.useState(false);
  const configGravadaSemEmpresa =
    !empresaTocada && empresa === EMPRESA_PADRAO && (agent.credential_id !== null || agent.model !== null);
  const faltaChave = empresa !== EMPRESA_PADRAO && credentialId === "";

  function trocarEmpresa(nova: string) {
    setEmpresaTocada(true);
    // Chave e modelo dependem da empresa: trocar uma deixa a outra sem sentido.
    setEmpresa(nova);
    setCredentialId("");
    setModel("");
  }

  function alternarFunil(id: string) {
    setPipelineIds((atual) => (atual.includes(id) ? atual.filter((p) => p !== id) : [...atual, id]));
  }

  async function salvar() {
    if (!limiteValido || name.trim() === "" || faltaChave) return;
    setSaving(true);
    try {
      await apiClient.patch(`/api/v1/ai/system-agents/${agent.id}`, {
        name: name.trim(),
        enabled,
        instructions,
        credential_id: configGravadaSemEmpresa
          ? agent.credential_id
          : empresa === EMPRESA_PADRAO || credentialId === ""
            ? null
            : credentialId,
        model: configGravadaSemEmpresa
          ? agent.model
          : empresa === EMPRESA_PADRAO || model.trim() === ""
            ? null
            : model.trim(),
        pipeline_ids: pipelineIds,
        permissions,
        read_media: readMedia,
        daily_run_limit: limiteNumero,
      });
      toast.success(t("Agente do sistema salvo."));
      router.refresh();
    } catch (err) {
      showApiError(err);
    } finally {
      setSaving(false);
    }
  }

  async function excluir() {
    if (!window.confirm(t("Excluir este agente do sistema? O histórico dele também sai."))) return;
    setDeleting(true);
    try {
      await apiClient.delete(`/api/v1/ai/system-agents/${agent.id}`);
      router.push("/app/ai/system-agents");
      router.refresh();
    } catch (err) {
      showApiError(err);
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
        {t("Este agente nunca envia mensagens ao cliente.")}
      </div>
      {limiteAtingidoHoje ? (
        <div role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {t("Limite diário atingido — volta amanhã")}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("Configuração")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sa-nome">{t("Nome")}</Label>
            <Input id="sa-nome" value={name} disabled={!canEdit} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="sa-ligado" checked={enabled} disabled={!canEdit} onCheckedChange={setEnabled} />
            <Label htmlFor="sa-ligado">{t("Ligado")}</Label>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sa-instrucoes">{t("Instruções")}</Label>
            <Textarea
              id="sa-instrucoes"
              rows={8}
              value={instructions}
              disabled={!canEdit}
              placeholder={t("Ex.: quando o cliente mandar o comprovante, mova o lead para Pago e anote o valor.")}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-medium">{t("A inteligência que ele usa")}</h3>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sa-empresa">{t("Empresa de inteligência artificial")}</Label>
              <Select value={empresa} onValueChange={trocarEmpresa} disabled={!canEdit}>
                <SelectTrigger id="sa-empresa">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EMPRESA_PADRAO}>{t("Padrão da organização")}</SelectItem>
                  {PROVEDORES.filter(
                    (p) => (provedoresOferecidos ?? SEM_A_ASSINATURA).includes(p.id) || p.id === empresa,
                  ).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.rotulo}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {configGravadaSemEmpresa ? (
              <p className="text-xs text-muted-foreground">
                {t("A chave e o modelo já gravados continuam valendo até você escolher uma empresa.")}
              </p>
            ) : null}
            {empresa === EMPRESA_PADRAO ? (
              <p className="text-xs text-muted-foreground">
                {t("Usa a empresa, o modelo e a chave que a organização já escolheu.")}
              </p>
            ) : (
              <>
                <ModelPicker
                  provider={empresa as Provider}
                  value={model}
                  onChange={(modelId) => setModel(modelId)}
                  disabled={!canEdit}
                  id="sa-modelo"
                  placeholder={t("Modelo padrão da empresa")}
                />
                <CredentialPicker
                  provider={empresa as Provider}
                  credentials={credentials as unknown as CredentialRow[]}
                  value={credentialId}
                  onChange={setCredentialId}
                  disabled={!canEdit}
                  id="sa-credencial"
                />
                {faltaChave ? (
                  <p className="text-xs text-destructive">
                    {t("Escolha a chave de acesso da empresa de inteligência artificial.")}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("Funis")}</CardTitle>
          <CardDescription>{t("O agente só age em leads destes funis.")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {pipelines.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("Nenhum funil criado ainda.")}</p>
          ) : (
            pipelines.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={pipelineIds.includes(p.id)}
                  disabled={!canEdit}
                  onChange={() => alternarFunil(p.id)}
                />
                {p.name}
              </label>
            ))
          )}
          {sobrepostos.length > 0 ? (
            <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">
              {t("Outro agente do sistema também cobre um destes funis:")}{" "}
              {sobrepostos.map((o) => o.name).join(", ")}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("Permissões")}</CardTitle>
          <CardDescription>{t("O que o agente pode fazer no CRM. Ele nunca envia mensagem nem apaga nada.")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {CHAVES_DE_PERMISSAO.map((chave) => {
            const rotulo = rotuloDaPermissao(chave, t);
            return (
              <div key={chave} className="flex items-center gap-2">
                <Switch
                  id={`sa-perm-${chave}`}
                  aria-label={`${t("Permissão:")} ${rotulo}`}
                  checked={permissions[chave]}
                  disabled={!canEdit}
                  onCheckedChange={(v) => setPermissions((p) => ({ ...p, [chave]: v }))}
                />
                <Label htmlFor={`sa-perm-${chave}`}>{rotulo}</Label>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <div className="flex items-center gap-2">
            <Switch id="sa-midia" checked={readMedia} disabled={!canEdit} onCheckedChange={setReadMedia} />
            <Label htmlFor="sa-midia">{t("Ler fotos e documentos")}</Label>
          </div>
          <div className="flex max-w-xs flex-col gap-1.5">
            <Label htmlFor="sa-limite">{t("Limite diário de execuções")}</Label>
            <Input
              id="sa-limite"
              type="number"
              min={1}
              max={100000}
              value={limit}
              disabled={!canEdit}
              onChange={(e) => setLimit(e.target.value)}
            />
            {!limiteValido ? (
              <p className="text-xs text-destructive">{t("Use um número entre 1 e 100000.")}</p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {canEdit ? (
        <div className="flex gap-2">
          <Button onClick={salvar} disabled={saving || !limiteValido || name.trim() === "" || faltaChave}>
            {t("Salvar")}
          </Button>
          <Button variant="outline" onClick={excluir} disabled={deleting}>
            {t("Excluir")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

interface AcaoDoRun {
  ferramenta?: string;
  resumo?: string;
  status?: string;
}
export interface RunRow {
  id: string;
  lead_id: string | null;
  outcome: string;
  actions: AcaoDoRun[] | null;
  reason: string | null;
  created_at: string;
}
export interface ResumoDosRuns {
  execucoes: number;
  agiu: number;
  custo_usd_micros: number;
  limite_atingido_hoje: boolean;
}

export function HistoricoDeExecucoes({ runs }: { runs: RunRow[] }) {
  const t = useT();
  if (runs.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("Nenhuma execução ainda.")}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="p-2">{t("Quando")}</th>
            <th className="p-2">{t("Lead")}</th>
            <th className="p-2">{t("Resultado")}</th>
            <th className="p-2">{t("Ações")}</th>
            <th className="p-2">{t("Motivo")}</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} className="border-t border-border align-top">
              <td className="whitespace-nowrap p-2">{new Date(r.created_at).toLocaleString()}</td>
              <td className="p-2">
                {r.lead_id ? (
                  <Link className="underline" href={`/app/leads/${r.lead_id}`}>
                    {t("Abrir lead")}
                  </Link>
                ) : (
                  "—"
                )}
              </td>
              <td className="p-2">
                <Badge variant={r.outcome === "erro" ? "destructive" : "secondary"}>
                  {rotuloDoResultado(r.outcome, t)}
                </Badge>
              </td>
              <td className="p-2">
                {(r.actions ?? []).length === 0
                  ? "—"
                  : (r.actions ?? []).map((a, i) => (
                      <div key={i}>
                        {a.resumo ?? a.ferramenta}
                        {a.status && a.status !== "feita" ? ` (${a.status})` : ""}
                      </div>
                    ))}
              </td>
              <td className="p-2">{r.reason ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Junta o form e o histórico; busca `/runs` no cliente para o resumo e a tabela. */
export function SystemAgentEditor(props: Omit<FormProps, "limiteAtingidoHoje">) {
  const t = useT();
  const [runs, setRuns] = React.useState<RunRow[]>([]);
  const [resumo, setResumo] = React.useState<ResumoDosRuns | null>(null);

  React.useEffect(() => {
    let vivo = true;
    apiClient
      .get<{ data: { runs: RunRow[]; resumo: ResumoDosRuns } }>(`/api/v1/ai/system-agents/${props.agent.id}/runs`)
      .then((r) => {
        if (!vivo) return;
        setRuns(r.data.runs);
        setResumo(r.data.resumo);
      })
      .catch((err) => showApiError(err));
    return () => {
      vivo = false;
    };
  }, [props.agent.id]);

  return (
    <div className="flex flex-col gap-6">
      <Link href="/app/ai/system-agents" className="text-sm text-muted-foreground underline">
        {t("Voltar para Agente do sistema")}
      </Link>
      <SystemAgentForm {...props} limiteAtingidoHoje={resumo?.limite_atingido_hoje ?? false} />
      <Card>
        <CardHeader>
          <CardTitle>{t("Histórico de execuções")}</CardTitle>
          {resumo ? (
            <CardDescription>
              {t("Últimos 7 dias:")} {resumo.execucoes} {t("execuções")} · {resumo.agiu} {t("com ação")} · US${" "}
              {(resumo.custo_usd_micros / 1_000_000).toFixed(2)}
            </CardDescription>
          ) : null}
        </CardHeader>
        <CardContent>
          <HistoricoDeExecucoes runs={runs} />
        </CardContent>
      </Card>
    </div>
  );
}
