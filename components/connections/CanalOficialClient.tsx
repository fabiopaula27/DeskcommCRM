"use client";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  useOfficialChannel,
  useRegistrarNumeroOficial,
  useRegistrarWebhookOficial,
  useVerPinOficial,
} from "@/hooks/channels/useOfficialChannel";
import { copyToClipboard } from "@/lib/clipboard";
import { useT } from "@/hooks/i18n/useT";
import { ChannelAiAccess } from "./ChannelAiAccess";
import { ParaIntegrar } from "./ParaIntegrar";
import { BotaoConectarComMeta } from "./meta/BotaoConectarComMeta";

/** Campo somente-leitura com botão de copiar — o que o operador cola na Meta. */
function ParaColar({
  rotulo,
  valor,
  semValor,
}: {
  rotulo: string;
  valor: string | null;
  /** O que dizer quando não há valor para mostrar — que nem sempre é "falta configurar". */
  semValor?: React.ReactNode;
}) {
  const t = useT();
  if (!valor) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {rotulo}
        </span>
        {semValor}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {rotulo}
      </span>
      <div className="flex items-center gap-2">
        <code className="flex-1 overflow-x-auto rounded-md bg-muted px-2 py-1.5 text-xs">{valor}</code>
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            await copyToClipboard(valor);
            toast.success(t("Copiado."));
          }}
        >
          {t("Copiar")}
        </Button>
      </div>
    </div>
  );
}

export function CanalOficialClient() {
  const t = useT();
  const { data, isPending } = useOfficialChannel();
  const registrarWebhook = useRegistrarWebhookOficial();
  const registrarNumero = useRegistrarNumeroOficial();
  const verPin = useVerPinOficial();
  // O PIN só vive na memória da tela, depois de um clique — nunca vem no GET.
  const [pin, setPin] = useState<string | null>(null);

  const estado = data?.data;

  if (isPending) return <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>;

  return (
    <div className="flex flex-col gap-4" data-testid="canal-oficial-root">
      {estado?.connected ? (
        <Card className="p-4" data-testid="canal-conectado">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{estado.displayName}</span>
            {estado.phoneNumber ? (
              <Badge variant="outline" className="font-mono text-xs">
                {estado.phoneNumber}
              </Badge>
            ) : null}
            <Badge>{estado.status ?? "—"}</Badge>
            {/* Mostra que o token EXISTE, nunca qual é. */}
            <Badge variant={estado.hasToken ? "outline" : "destructive"}>
              {estado.hasToken ? t("credencial guardada") : t("sem credencial")}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            WABA <span className="font-mono">{estado.wabaId}</span> · {t("número")}{" "}
            <span className="font-mono">{estado.phoneNumberId}</span>
          </p>
        </Card>
      ) : null}
      {estado?.channel_session_id && <ChannelAiAccess channelId={estado.channel_session_id} />}

      {estado?.webhook ? (
        <Card className="flex flex-col gap-3 p-4">
          <div>
            <h2 className="font-medium">
              {estado.webhookRegistro?.registrado
                ? t("Webhook registrado pela instalação")
                : t("Cole isto no painel da Meta")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {estado.webhookRegistro?.registrado ? (
                t(
                  "O CRM apontou o webhook deste número para cá — não é preciso colar nada no painel da Meta. Os valores abaixo ficam para conferência.",
                )
              ) : (
                <>
                  {t("Em")} <strong>WhatsApp → {t("Configuração")}</strong>
                  {t(", na seção de Webhook. Sem esse passo o canal envia, mas")}{" "}
                  <strong>{t("não recebe")}</strong>
                  {t(" — as respostas do cliente não chegam e a janela de 24 horas nunca abre.")}
                </>
              )}
            </p>
          </div>

          {/*
            O aviso só aparece quando o CRM TENTOU registrar e não conseguiu. Nulo
            (banco sem a migration 0311) cai no passo manual acima, que continua
            verdadeiro — a tela nunca diz "registrado" sem ter registrado.
          */}
          {estado.webhookRegistro && !estado.webhookRegistro.registrado ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
              <Badge
                variant="outline"
                className="border-amber-500/60 font-normal text-amber-700 dark:text-amber-400"
              >
                {t("Webhook pendente")}
              </Badge>
              <span className="text-sm">
                {estado.webhookRegistro.erro ?? t("o registro ainda não foi feito")}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => registrarWebhook.mutate()}
                disabled={registrarWebhook.isPending}
              >
                {registrarWebhook.isPending ? t("Tentando…") : t("Tentar de novo")}
              </Button>
            </div>
          ) : null}

          <ParaColar rotulo={t("URL de callback")} valor={estado.webhook.callbackUrl} />
          <ParaColar
            rotulo={t("Token de verificação")}
            valor={estado.webhook.verifyToken}
            semValor={
              // Desde a 0257 o token vive na tela de administração da instalação
              // e é mostrado UMA vez, quando é gerado. Mandar "definir no
              // servidor" quem já cadastrou tudo por lá seria mandá-lo editar um
              // arquivo que ele não precisa abrir — e o valor do arquivo nem é
              // mais o que a Meta precisa receber.
              <span className="flex flex-col items-start gap-1">
                {estado.webhook.verifyTokenOrigem === "instalacao" ? (
                  <span className="text-sm text-muted-foreground" data-testid="token-na-instalacao">
                    {t("Já cadastrado na administração da instalação. Ele aparece uma vez só, quando é gerado — se não foi guardado, quem administra a instalação gera outro em Admin › API Oficial (Meta).")}
                  </span>
                ) : (
                  <span className="text-sm text-destructive" data-testid="token-nao-configurado">
                    {t("Ainda não configurado. Quem administra a instalação cadastra em Admin › API Oficial (Meta), e o token aparece lá pronto para copiar.")}
                  </span>
                )}
                {estado.webhook.configurarEm ? (
                  <Link
                    href={estado.webhook.configurarEm}
                    data-testid="abrir-app-da-meta"
                    className="text-sm font-medium underline underline-offset-2"
                  >
                    {t("Abrir API Oficial (Meta) na administração")}
                  </Link>
                ) : null}
              </span>
            }
          />
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("Campos a assinar")}
            </span>
            <div className="flex flex-wrap gap-1">
              {estado.webhook.fields.map((f) => (
                <Badge key={f} variant="outline" className="font-mono text-xs">
                  {f}
                </Badge>
              ))}
            </div>
          </div>
        </Card>
      ) : null}

      {estado?.connected ? (
        <ParaIntegrar
          campos={[
            { rotulo: t("Endpoint da API"), valor: estado.endpoint ?? null },
            { rotulo: t("ID do número de telefone"), valor: estado.phoneNumberId ?? null },
            { rotulo: t("ID da conta do WhatsApp Business"), valor: estado.wabaId ?? null },
          ]}
          ajuda={
            <div className="space-y-1.5">
              <p>
                {t(
                  "O token de acesso é criado no painel da Meta: Configurações do Business → Usuários do sistema → gerar token permanente.",
                )}
              </p>
              <p>
                {t(
                  "O webhook de um número aponta para um só destino. Para os dois CRMs receberem ao mesmo tempo, um deles precisa reencaminhar as mensagens ao outro.",
                )}
              </p>
            </div>
          }
          aviso={
            <>
              {t("Um número tem um único webhook.")}{" "}
              {t("Para operar em dois CRMs ao mesmo tempo, configure o reencaminhamento de mensagens.")}
            </>
          }
        />
      ) : null}

      {estado?.connected && estado.registro && estado.registro.modo === "novo" && estado.registro.erro ? (
        <Card className="flex flex-col gap-2 p-4" data-testid="registro-do-numero">
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
            <Badge
              variant="outline"
              className="border-amber-500/60 font-normal text-amber-700 dark:text-amber-400"
            >
              {t("Número ainda não registrado")}
            </Badge>
            <span className="text-sm">{estado.registro.erro}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                registrarNumero.mutate(undefined, {
                  onSuccess: (r) => {
                    const sufixo = r.data.naoSalvo
                      ? ` ${t("Não foi possível gravar o resultado.")}`
                      : "";
                    if (r.data.registrado) {
                      setPin(null);
                      toast.success(`${t("Número registrado na Meta.")}${sufixo}`);
                    } else {
                      toast.error(
                        `${t("A Meta recusou o registro:")} ${r.data.erro ?? t("motivo desconhecido")}${sufixo}`,
                      );
                    }
                  },
                })
              }
              disabled={registrarNumero.isPending}
            >
              {registrarNumero.isPending ? t("Tentando…") : t("Tentar de novo")}
            </Button>
            {estado.registro.temPin ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => verPin.mutate(undefined, { onSuccess: (r) => setPin(r.data.pin) })}
                disabled={verPin.isPending}
              >
                {t("Ver PIN")}
              </Button>
            ) : null}
          </div>
          {pin ? (
            <p className="text-sm">
              {t("PIN de confirmação em duas etapas:")}{" "}
              <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono">{pin}</code>
            </p>
          ) : null}
        </Card>
      ) : null}

      <Card className="p-4">
        <h2 className="font-medium">
          {estado?.connected ? t("Reconectar com a Meta") : t("Conectar canal oficial")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(
            "A janela oficial da Meta abre para você entrar na sua conta, escolher a conta do WhatsApp Business e o número — novo ou o que já usa no app WhatsApp Business. Nenhum token é digitado aqui.",
          )}
        </p>
        <div className="mt-4">
          {estado?.cadastroIncorporado ? (
            <BotaoConectarComMeta
              appId={estado.cadastroIncorporado.appId}
              configId={estado.cadastroIncorporado.configId}
              graphVersion={estado.cadastroIncorporado.graphVersion}
              onConectado={() => setPin(null)}
            />
          ) : (
            <div className="flex flex-col items-start gap-1" data-testid="meta-nao-configurada">
              <span className="text-sm text-destructive">
                {t("O administrador da instalação ainda não configurou a conexão com a Meta.")}
              </span>
              {estado?.adminMetaEm ? (
                <Link
                  href={estado.adminMetaEm}
                  className="text-sm font-medium underline underline-offset-2"
                >
                  {t("Cadastrar App ID e config_id em Admin › API Oficial (Meta)")}
                </Link>
              ) : (
                <span className="text-sm text-muted-foreground">
                  {t("Peça ao administrador da instalação para cadastrar o App da Meta.")}
                </span>
              )}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
