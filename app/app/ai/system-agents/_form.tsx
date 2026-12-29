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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { CredentialPicker } from "@/app/app/ai/agents/[id]/_components/CredentialPicker";
import { ModelPicker, type Provider } from "@/app/app/ai/agents/[id]/_components/ModelPicker";
import type { CredentialRow } from "@/hooks/ai/useCredentials";
import { PROVEDORES, PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import { OPCAO_IA_PADRAO, rotuloDaIaPadrao } from "@/lib/ai/ia-padrao-tela";
import {
  CONFIG_DE_AVALIACAO_PADRAO,
  normalizarConfigDeAvaliacao,
  type ConfigDeAvaliacao,
} from "@/lib/avaliacao-atendimento/config";
import { ConfigDeAvaliacaoCampos, configDeAvaliacaoValida } from "./_components/ConfigDeAvaliacao";
import { AvaliarAnteriores } from "./_components/AvaliarAnteriores";
import { VerificarAnteriores } from "./_components/VerificarAnteriores";
import {
  CHAVES_DE_PERMISSAO,
  type FonteDeProdutos,
  type Permissoes,
  normalizarPermissoes,
} from "@/lib/agente-do-sistema/config";
import {
  INSTRUCAO_MAX,
  TIPOS_DE_MIDIA,
  normalizarMediaSettings,
  type ConfigDeMidia,
  type MediaSettings,
  type Origem,
  type TipoDeMidia,
} from "@/lib/agente-do-sistema/media-settings";

export interface SystemAgentRow {
  id: string;
  name: string;
  enabled: boolean;
  instructions: string;
  credential_id: string | null;
  model: string | null;
  /** "Padrão da organização" (migration 9139). Ausente num banco sem ela = false. */
  usa_ia_padrao?: boolean;
  pipeline_ids: string[];
  permissions: Permissoes;
  read_media: boolean;
  daily_run_limit: number;
  /** Ausentes num banco sem a migration 9133 (a leitura cai no fallback de colunas). */
  media_settings?: unknown;
  /** Ausentes num banco sem a migration 9135: vale `padrao` / configuração padrão. */
  kind?: "padrao" | "atendimento";
  evaluation_settings?: unknown;
}

type Tipo = "padrao" | "atendimento";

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

/** "Configuração de IA da organização": nem empresa, nem modelo, nem chave — o turno usa o que a organização já escolheu. */
const EMPRESA_PADRAO = "__padrao__";

const SEM_A_ASSINATURA: readonly string[] = PROVEDORES.map((p) => p.id).filter(
  (id) => id !== PROVEDOR_POR_ASSINATURA,
);

/**
 * A empresa com que a tela abre. Não há coluna de provedor no agente do sistema:
 * ela é derivada — primeiro da chave gravada (a que o runtime de fato usa), depois
 * do prefixo `empresa/modelo` do modelo gravado, senão "Configuração de IA da organização".
 * Só vale id que `PROVEDORES` conhece; o resto abriria o campo em branco.
 */
export function empresaInicial(
  credentialId: string | null,
  model: string | null,
  credentials: readonly { id: string; provider: string }[],
): string {
  const conhecidos = PROVEDORES.map((p) => p.id) as string[];
  const daChave = credentialId
    ? credentials.find((c) => c.id === credentialId)?.provider
    : undefined;
  if (daChave && conhecidos.includes(daChave)) return daChave;
  const prefixo = model?.includes("/") ? model.split("/")[0] : undefined;
  if (prefixo && conhecidos.includes(prefixo)) return prefixo;
  return EMPRESA_PADRAO;
}
const MIDIA_VAZIA: ConfigDeMidia = {
  ativo: false,
  origem: "equipe",
  instrucao: "",
  exemplo_path: null,
};
const ACCEPT_DO_EXEMPLO: Record<TipoDeMidia, string> = {
  foto: "image/jpeg,image/png,image/webp",
  documento: "application/pdf",
};

function nomeDoArquivo(path: string): string {
  return path.split("/").pop() ?? path;
}

export interface OtherAgentLite {
  id: string;
  name: string;
  pipeline_ids: string[];
}

type Chave = (typeof CHAVES_DE_PERMISSAO)[number];

const FONTES: readonly FonteDeProdutos[] = ["conversa", "midia", "ambos"];

function rotuloDaFonte(f: FonteDeProdutos, t: Traduzir): string {
  switch (f) {
    case "conversa":
      return t("Da conversa");
    case "midia":
      return t("Somente de documento ou foto");
    case "ambos":
      return t("Do que estiver disponível (conversa, documento ou foto)");
  }
}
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
    case "produtos":
      return t("Preencher produtos e serviços");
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
  /** IA padrão da instalação (Cobrança › IA), ou `null`/ausente quando não configurada. */
  iaPadrao?: { provider: string; model: string } | null;
  otherAgents: OtherAgentLite[];
  limiteAtingidoHoje: boolean;
  canEdit: boolean;
  /** Produtos ATIVOS do catálogo da organização — opções do «produto padrão». */
  produtosAtivos?: { id: string; nome: string }[];
}

export function SystemAgentForm({
  agent,
  pipelines,
  credentials,
  provedoresOferecidos,
  iaPadrao,
  otherAgents,
  limiteAtingidoHoje,
  canEdit,
  produtosAtivos = [],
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
  const [usaIaPadrao, setUsaIaPadrao] = React.useState(agent.usa_ia_padrao === true);
  const [pipelineIds, setPipelineIds] = React.useState<string[]>(agent.pipeline_ids);
  const [permissions, setPermissions] = React.useState<Permissoes>(() => normalizarPermissoes(agent.permissions));
  const [readMedia, setReadMedia] = React.useState(agent.read_media);
  const [midia, setMidia] = React.useState<Record<TipoDeMidia, ConfigDeMidia>>(() => {
    const m: MediaSettings = normalizarMediaSettings(agent.media_settings);
    return { foto: m.foto ?? MIDIA_VAZIA, documento: m.documento ?? MIDIA_VAZIA };
  });
  const [enviandoExemplo, setEnviandoExemplo] = React.useState<TipoDeMidia | null>(null);
  const [kind, setKind] = React.useState<Tipo>(
    agent.kind === "atendimento" ? "atendimento" : "padrao",
  );
  const [avaliacao, setAvaliacao] = React.useState<ConfigDeAvaliacao>(() =>
    agent.evaluation_settings === undefined
      ? CONFIG_DE_AVALIACAO_PADRAO
      : normalizarConfigDeAvaliacao(agent.evaluation_settings),
  );
  const [limit, setLimit] = React.useState(String(agent.daily_run_limit));
  const [saving, setSaving] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  const atendimento = kind === "atendimento";
  const leituraDeMidiaLigada = readMedia && TIPOS_DE_MIDIA.some((tp) => midia[tp].ativo);
  const avaliacaoValida = !atendimento || configDeAvaliacaoValida(avaliacao);

  function trocarTipo(novo: Tipo) {
    if (novo === kind) return;
    if (!window.confirm(t("Mudar o tipo muda o que este agente faz. Continuar?"))) return;
    setKind(novo);
  }

  const limiteNumero = Number(limit);
  const limiteValido =
    Number.isInteger(limiteNumero) && limiteNumero >= 1 && limiteNumero <= 100000;

  function mudarMidia(tipo: TipoDeMidia, parte: Partial<ConfigDeMidia>) {
    setMidia((m) => ({ ...m, [tipo]: { ...m[tipo], ...parte } }));
  }

  async function enviarExemplo(tipo: TipoDeMidia, arquivo: File) {
    setEnviandoExemplo(tipo);
    try {
      const form = new FormData();
      form.append("tipo", tipo);
      form.append("arquivo", arquivo);
      const res = await fetch(`/api/v1/ai/system-agents/${agent.id}/exemplo`, {
        method: "POST",
        body: form,
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { exemplo_path?: string };
        error?: { message?: string };
      } | null;
      if (!res.ok || !json?.data?.exemplo_path) {
        toast.error(json?.error?.message ?? t("Não consegui enviar o exemplo."));
        return;
      }
      mudarMidia(tipo, { exemplo_path: json.data.exemplo_path });
      toast.success(t("Exemplo enviado."));
    } catch {
      toast.error(t("Não consegui enviar o exemplo."));
    } finally {
      setEnviandoExemplo(null);
    }
  }

  async function removerExemplo(tipo: TipoDeMidia) {
    setEnviandoExemplo(tipo);
    try {
      await apiClient.delete(`/api/v1/ai/system-agents/${agent.id}/exemplo?tipo=${tipo}`);
      mudarMidia(tipo, { exemplo_path: null });
    } catch (err) {
      showApiError(err);
    } finally {
      setEnviandoExemplo(null);
    }
  }

  const sobrepostos = otherAgents.filter(
    (o) => o.id !== agent.id && o.pipeline_ids.some((p) => pipelineIds.includes(p)),
  );

  // Empresa que a tela não soube derivar de uma config JÁ gravada: enquanto a
  // pessoa não mexer nela, o que está gravado segue valendo (nunca vira null calado).
  const [empresaTocada, setEmpresaTocada] = React.useState(false);
  const configGravadaSemEmpresa =
    !empresaTocada &&
    empresa === EMPRESA_PADRAO &&
    (agent.credential_id !== null || agent.model !== null);
  const faltaChave = !usaIaPadrao && empresa !== EMPRESA_PADRAO && credentialId === "";
  const semIaPadrao = usaIaPadrao && !iaPadrao;

  function trocarEmpresa(nova: string) {
    setEmpresaTocada(true);
    if (nova === OPCAO_IA_PADRAO) {
      setUsaIaPadrao(true);
      return;
    }
    setUsaIaPadrao(false);
    // Chave e modelo dependem da empresa: trocar uma deixa a outra sem sentido.
    setEmpresa(nova);
    setCredentialId("");
    setModel("");
  }

  function alternarFunil(id: string) {
    setPipelineIds((atual) =>
      atual.includes(id) ? atual.filter((p) => p !== id) : [...atual, id],
    );
  }

  async function salvar() {
    if (saving || enviandoExemplo !== null) return;
    if (!limiteValido || name.trim() === "" || faltaChave || semIaPadrao || !avaliacaoValida) return;
    setSaving(true);
    try {
      await apiClient.patch(`/api/v1/ai/system-agents/${agent.id}`, {
        name: name.trim(),
        enabled,
        instructions,
        // Mandado só quando difere do gravado: banco sem a 9139 segue salvando o resto.
        ...(usaIaPadrao !== (agent.usa_ia_padrao === true) ? { usa_ia_padrao: usaIaPadrao } : {}),
        credential_id: usaIaPadrao
          ? null
          : configGravadaSemEmpresa
          ? agent.credential_id
          : empresa === EMPRESA_PADRAO || credentialId === ""
            ? null
            : credentialId,
        model: usaIaPadrao
          ? null
          : configGravadaSemEmpresa
          ? agent.model
          : empresa === EMPRESA_PADRAO || model.trim() === ""
            ? null
            : model.trim(),
        pipeline_ids: pipelineIds,
        kind,
        ...(atendimento ? { evaluation_settings: avaliacao } : {}),
        permissions,
        read_media: readMedia,
        daily_run_limit: limiteNumero,
        // `exemplo_path` fica de fora: só a rota /exemplo põe e tira o arquivo.
        media_settings: Object.fromEntries(
          TIPOS_DE_MIDIA.map((tp) => [
            tp,
            { ativo: midia[tp].ativo, origem: midia[tp].origem, instrucao: midia[tp].instrucao },
          ]),
        ),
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
        <div
          role="status"
          className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
        >
          {t("Limite diário atingido — volta amanhã")}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("Configuração")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <span id="sa-tipo-rotulo" className="text-sm font-medium">
              {t("Tipo de agente")}
            </span>
            <div
              role="radiogroup"
              aria-labelledby="sa-tipo-rotulo"
              className="inline-flex w-fit rounded-md border border-border p-0.5"
            >
              {(
                [
                  ["padrao", t("Agente padrão")],
                  ["atendimento", t("Agente de atendimento")],
                ] as const
              ).map(([valor, rotulo]) => (
                <button
                  key={valor}
                  type="button"
                  role="radio"
                  aria-checked={kind === valor}
                  disabled={!canEdit}
                  onClick={() => trocarTipo(valor)}
                  className={
                    "rounded-sm px-3 py-1.5 text-sm transition-colors " +
                    (kind === valor
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted")
                  }
                >
                  {rotulo}
                </button>
              ))}
            </div>
            {atendimento ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  "Avalia conversas paradas com nota por critério. Nunca envia mensagem nem altera o CRM.",
                )}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sa-nome">{t("Nome")}</Label>
            <Input
              id="sa-nome"
              value={name}
              disabled={!canEdit}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2">
            <Switch
              id="sa-ligado"
              checked={enabled}
              disabled={!canEdit}
              onCheckedChange={setEnabled}
            />
            <Label htmlFor="sa-ligado">{t("Ligado")}</Label>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sa-instrucoes">{t("Instruções")}</Label>
            <Textarea
              id="sa-instrucoes"
              rows={8}
              value={instructions}
              disabled={!canEdit}
              placeholder={t(
                "Ex.: quando o cliente mandar o comprovante, mova o lead para Pago e anote o valor.",
              )}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-medium">{t("A inteligência que ele usa")}</h3>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sa-empresa">{t("Empresa de inteligência artificial")}</Label>
              <Select value={usaIaPadrao ? OPCAO_IA_PADRAO : empresa} onValueChange={trocarEmpresa} disabled={!canEdit}>
                <SelectTrigger id="sa-empresa">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* IA do plano (9139): primeira opção quando configurada, ou se o agente já está nela. */}
                  {iaPadrao || usaIaPadrao ? (
                    <SelectItem value={OPCAO_IA_PADRAO}>{t("Padrão da organização")}</SelectItem>
                  ) : null}
                  {/* "Padrão da organização" agora é a IA do plano; esta é a config de IA da própria org. */}
                  <SelectItem value={EMPRESA_PADRAO}>{t("Configuração de IA da organização")}</SelectItem>
                  {PROVEDORES.filter(
                    (p) =>
                      (provedoresOferecidos ?? SEM_A_ASSINATURA).includes(p.id) || p.id === empresa,
                  ).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.rotulo}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {usaIaPadrao ? (
              iaPadrao ? (
                <p className="text-xs text-muted-foreground">
                  {t("IA fornecida pelo seu plano:")} {rotuloDaIaPadrao(iaPadrao)}
                </p>
              ) : (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  {t("A IA padrão não está configurada — fale com o suporte.")}
                </p>
              )
            ) : null}
            {!usaIaPadrao && configGravadaSemEmpresa ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  "A chave e o modelo já gravados continuam valendo até você escolher uma empresa.",
                )}
              </p>
            ) : null}
            {usaIaPadrao ? null : empresa === EMPRESA_PADRAO ? (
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

      {atendimento ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("Avaliação")}</CardTitle>
            <CardDescription>{t("Como o agente nota cada conversa.")}</CardDescription>
          </CardHeader>
          <CardContent>
            <ConfigDeAvaliacaoCampos
              value={avaliacao}
              onChange={setAvaliacao}
              disabled={!canEdit}
            />
            {agent.id && agent.kind === "atendimento" ? (
              <div className="mt-5">
                <AvaliarAnteriores agentId={agent.id} canEdit={canEdit} janelaInicial={avaliacao.janela_dias} />
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t("Permissões")}</CardTitle>
            <CardDescription>
              {t("O que o agente pode fazer no CRM. Ele nunca envia mensagem nem apaga nada.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {CHAVES_DE_PERMISSAO.map((chave) => {
              const rotulo = rotuloDaPermissao(chave, t);
              return (
                <div key={chave} className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <Switch
                      id={`sa-perm-${chave}`}
                      aria-label={`${t("Permissão:")} ${rotulo}`}
                      checked={permissions[chave]}
                      disabled={!canEdit}
                      onCheckedChange={(v) => setPermissions((p) => ({ ...p, [chave]: v }))}
                    />
                    <Label htmlFor={`sa-perm-${chave}`}>{rotulo}</Label>
                  </div>
                  {chave === "produtos" && permissions.produtos ? (
                    <div className="ml-10 flex flex-col gap-1">
                      <Label htmlFor="sa-produtos-padrao" className="text-sm font-medium">
                        {t("Quando não identificar o produto, lançar em:")}
                      </Label>
                      <select
                        id="sa-produtos-padrao"
                        className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                        value={permissions.produtos_padrao_id ?? ""}
                        disabled={!canEdit}
                        onChange={(e) =>
                          setPermissions((p) => ({ ...p, produtos_padrao_id: e.target.value === "" ? null : e.target.value }))
                        }
                      >
                        <option value="">{t("Nenhum (ignorar o item)")}</option>
                        {produtosAtivos.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nome}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  {chave === "produtos" && permissions.produtos ? (
                    <fieldset className="ml-10 flex flex-col gap-2">
                      <legend className="text-sm font-medium">
                        {t("De onde tirar a informação")}
                      </legend>
                      {FONTES.map((f) => (
                        <label key={f} className="flex items-center gap-2 text-sm">
                          <input
                            type="radio"
                            name="sa-produtos-fonte"
                            value={f}
                            checked={permissions.produtos_fonte === f}
                            disabled={!canEdit}
                            onChange={() => setPermissions((p) => ({ ...p, produtos_fonte: f }))}
                          />
                          {rotuloDaFonte(f, t)}
                        </label>
                      ))}
                      {permissions.produtos_fonte !== "conversa" && !leituraDeMidiaLigada ? (
                        <p className="text-sm text-muted-foreground">
                          {t("Ligue")} <strong>{t("Ler foto e documento")}</strong>{" "}
                          {t("para usar esta opção.")}
                        </p>
                      ) : null}
                    </fieldset>
                  ) : null}
                </div>
              );
            })}
            {agent.id && agent.kind === "padrao" ? (
              <div className="mt-2">
                <VerificarAnteriores
                  agentId={agent.id}
                  canEdit={canEdit}
                  opcoes={CHAVES_DE_PERMISSAO.filter((c) => permissions[c]).map((c) => ({
                    chave: c,
                    rotulo: rotuloDaPermissao(c, t),
                  }))}
                />
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          {atendimento ? null : (
            <div className="flex items-center gap-2">
              <Switch
                id="sa-midia"
                checked={readMedia}
                disabled={!canEdit}
                onCheckedChange={setReadMedia}
              />
              <Label htmlFor="sa-midia">{t("Ler fotos e documentos")}</Label>
            </div>
          )}
          {readMedia && !atendimento
            ? TIPOS_DE_MIDIA.map((tipo) => {
                const c = midia[tipo];
                const nome = tipo === "foto" ? t("Foto") : t("Documento");
                return (
                  <div
                    key={tipo}
                    className="flex flex-col gap-3 rounded-md border border-border p-3"
                  >
                    <div className="flex items-center gap-2">
                      <Switch
                        id={`sa-midia-${tipo}`}
                        aria-label={nome}
                        checked={c.ativo}
                        disabled={!canEdit}
                        onCheckedChange={(v) => mudarMidia(tipo, { ativo: v })}
                      />
                      <Label htmlFor={`sa-midia-${tipo}`}>{nome}</Label>
                    </div>
                    {c.ativo ? (
                      <div className="flex flex-col gap-3 pl-1">
                        <div className="flex max-w-xs flex-col gap-1.5">
                          <Label htmlFor={`sa-origem-${tipo}`}>{t("De quem ler")}</Label>
                          <Select
                            value={c.origem}
                            onValueChange={(v) => mudarMidia(tipo, { origem: v as Origem })}
                            disabled={!canEdit}
                          >
                            <SelectTrigger id={`sa-origem-${tipo}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="equipe">{t("Só da equipe")}</SelectItem>
                              <SelectItem value="lead">{t("Só do lead")}</SelectItem>
                              <SelectItem value="ambos">{t("Dos dois")}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <Label htmlFor={`sa-exemplo-${tipo}`}>
                            {tipo === "foto" ? t("Exemplo de foto") : t("Exemplo de documento")}
                          </Label>
                          {c.exemplo_path ? (
                            <div className="flex items-center gap-2 text-sm">
                              <span>{nomeDoArquivo(c.exemplo_path)}</span>
                              {canEdit ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={enviandoExemplo !== null || saving}
                                  aria-label={
                                    tipo === "foto"
                                      ? t("Remover exemplo de foto")
                                      : t("Remover exemplo de documento")
                                  }
                                  onClick={() => removerExemplo(tipo)}
                                >
                                  {t("Remover")}
                                </Button>
                              ) : null}
                            </div>
                          ) : null}
                          {canEdit ? (
                            <Input
                              id={`sa-exemplo-${tipo}`}
                              type="file"
                              accept={ACCEPT_DO_EXEMPLO[tipo]}
                              disabled={enviandoExemplo !== null || saving}
                              onChange={(e) => {
                                const arq = e.target.files?.[0];
                                e.target.value = "";
                                if (arq) void enviarExemplo(tipo, arq);
                              }}
                            />
                          ) : null}
                          {canEdit ? (
                            <p className="text-xs text-muted-foreground">
                              {t("O exemplo é salvo na hora, sem precisar clicar em Salvar.")}
                            </p>
                          ) : null}
                          <p className="text-xs text-muted-foreground">
                            {tipo === "foto"
                              ? t(
                                  "Mostra à IA como é uma foto típica. JPG, PNG ou WebP, até 10 MB.",
                                )
                              : t("Mostra à IA como é um documento típico. PDF, até 10 MB.")}
                          </p>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <Label htmlFor={`sa-instrucao-${tipo}`}>{t("Instrução para a IA")}</Label>
                          <Textarea
                            id={`sa-instrucao-${tipo}`}
                            rows={3}
                            maxLength={INSTRUCAO_MAX}
                            value={c.instrucao}
                            disabled={!canEdit}
                            placeholder={t("Ex.: leia o valor e a data do comprovante.")}
                            onChange={(e) => mudarMidia(tipo, { instrucao: e.target.value })}
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })
            : null}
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
          <Button
            onClick={salvar}
            disabled={
              saving ||
              enviandoExemplo !== null ||
              !limiteValido ||
              name.trim() === "" ||
              faltaChave ||
              !avaliacaoValida
            }
          >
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
              <td className="p-2 whitespace-nowrap">{new Date(r.created_at).toLocaleString()}</td>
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
      .get<{ data: { runs: RunRow[]; resumo: ResumoDosRuns } }>(
        `/api/v1/ai/system-agents/${props.agent.id}/runs`,
      )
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
              {t("Últimos 7 dias:")} {resumo.execucoes} {t("execuções")} · {resumo.agiu}{" "}
              {t("com ação")} · US$ {(resumo.custo_usd_micros / 1_000_000).toFixed(2)}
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
