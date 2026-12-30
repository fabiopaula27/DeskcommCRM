"use client";
/**
 * "Agendar mensagem" — botão da barra da conversa (ao lado de "Lembrar") e o popup.
 *
 * O formulário agenda; quem envia é o cron `scheduled-messages`, pela mesma porta
 * de saída do Inbox. O anexo sobe ANTES, pelo mesmo upload do composer
 * (`useUploadMedia` → bucket privado), e só o caminho vai para a linha agendada.
 * Fora da janela de disparo do canal é AVISO, não bloqueio: quem agenda decide.
 */
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { useMessageTemplates } from "@/hooks/inbox/useMessageTemplates";
import {
  abrirAnexoDaAgendada,
  useAgendarMensagem,
  useCancelarAgendada,
  useForaDaJanela,
  useMensagensAgendadas,
} from "@/hooks/inbox/useMensagensAgendadas";
import { useUploadMedia } from "@/hooks/inbox/useUploadMedia";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import { instanteValido, LIMITE_DO_TEXTO, ROTULO_DO_STATUS, STATUS_AGENDADA } from "@/lib/mensagem-agendada/tipos";
import { CalendarPlus, Trash } from "@/lib/ui/icons";

const ACEITA = "image/*,video/*,application/pdf,audio/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip";

interface Props {
  conversationId: string;
  disabled?: boolean;
}

type Tipo = "mensagem" | "resposta_rapida";

function formatar(iso: string, idioma: string, fuso: string | null | undefined): string {
  try {
    return new Intl.DateTimeFormat(idioma, {
      dateStyle: "short",
      timeStyle: "short",
      ...(fuso ? { timeZone: fuso } : {}),
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export function AgendarMensagemButton({ conversationId, disabled }: Props) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled}
        className="flex items-center gap-1"
        title={t("Agenda uma mensagem para sair sozinha na data e hora escolhidas.")}
        onClick={() => setAberto(true)}
      >
        <CalendarPlus size={12} weight="regular" aria-hidden />
        {t("Agendar mensagem")}
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Agendar mensagem")}</DialogTitle>
            <DialogDescription>
              {t("A mensagem sai sozinha na data e hora escolhidas, mesmo que o cliente responda antes.")}
            </DialogDescription>
          </DialogHeader>
          {aberto && <FormularioDeAgendamento conversationId={conversationId} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function FormularioDeAgendamento({ conversationId }: { conversationId: string }) {
  const t = useT();
  const idioma = tagDeIdioma(useIdioma());
  const [tipo, setTipo] = useState<Tipo>("mensagem");
  const [modeloId, setModeloId] = useState<string>("");
  const [texto, setTexto] = useState("");
  const [quando, setQuando] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const inputArquivo = useRef<HTMLInputElement>(null);
  const chave = useRef<string>(crypto.randomUUID());

  const modelos = useMessageTemplates();
  const lista = useMensagensAgendadas(conversationId);
  const upload = useUploadMedia();
  const agendar = useAgendarMensagem(conversationId);
  const cancelar = useCancelarAgendada(conversationId);

  const instanteIso = useMemo(() => {
    if (!quando) return null;
    const d = new Date(quando);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }, [quando]);
  const janela = useForaDaJanela(conversationId, instanteIso);
  const fuso = lista.data?.meta?.timezone ?? null;

  const ocupado = upload.isPending || agendar.isPending;

  async function enviar() {
    setErro(null);
    if (!texto.trim()) return setErro(t("Escreva a mensagem."));
    if (!instanteIso || !instanteValido(instanteIso)) return setErro(t("Escolha uma data e hora no futuro."));
    let anexo: Record<string, string | number> = {};
    if (arquivo) {
      const subido = await upload.mutateAsync({ conversationId, file: arquivo }).catch(() => null);
      if (!subido) return;
      anexo = {
        attachment_path: subido.storage_path,
        attachment_mime: subido.media_mime,
        attachment_name: arquivo.name.slice(0, 255),
        attachment_size_bytes: subido.media_size_bytes,
      };
    }
    agendar.mutate(
      { nova: { body: texto.trim(), send_at: instanteIso, ...anexo }, idempotencyKey: chave.current },
      {
        onSuccess: () => {
          chave.current = crypto.randomUUID();
          setTexto("");
          setQuando("");
          setModeloId("");
          setArquivo(null);
          if (inputArquivo.current) inputArquivo.current.value = "";
        },
      },
    );
  }

  const agendadas = lista.data?.data ?? [];

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="agendada-tipo">{t("Tipo")}</Label>
        <Select value={tipo} onValueChange={(v) => setTipo(v as Tipo)}>
          <SelectTrigger id="agendada-tipo">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="mensagem">{t("Mensagem")}</SelectItem>
            <SelectItem value="resposta_rapida">{t("Resposta rápida")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {tipo === "resposta_rapida" && (
        <div className="space-y-1.5">
          <Label htmlFor="agendada-modelo">{t("Resposta rápida")}</Label>
          <Select
            value={modeloId}
            onValueChange={(v) => {
              setModeloId(v);
              const m = modelos.data?.find((x) => x.id === v);
              if (m) setTexto(m.body.slice(0, LIMITE_DO_TEXTO));
            }}
          >
            <SelectTrigger id="agendada-modelo">
              <SelectValue placeholder={t("Escolha uma resposta rápida")} />
            </SelectTrigger>
            <SelectContent>
              {(modelos.data ?? []).map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {modelos.data?.length === 0 && (
            <p className="text-xs text-muted-foreground">{t("Nenhuma resposta rápida salva.")}</p>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="agendada-texto">{t("Mensagem")}</Label>
        <Textarea
          id="agendada-texto"
          value={texto}
          maxLength={LIMITE_DO_TEXTO}
          rows={4}
          onChange={(e) => setTexto(e.target.value)}
        />
        <p className="text-right text-xs text-muted-foreground" aria-live="polite">
          {texto.length}/{LIMITE_DO_TEXTO}
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="agendada-quando">{t("Data e hora de envio")}</Label>
        <Input id="agendada-quando" type="datetime-local" value={quando} onChange={(e) => setQuando(e.target.value)} />
        {janela.data === true && (
          <p className="text-xs text-amber-600" role="status">
            {t("Este horário está fora da janela de disparo do canal. A mensagem sai mesmo assim no horário escolhido.")}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="agendada-arquivo">{t("Arquivo (opcional)")}</Label>
        <Input
          id="agendada-arquivo"
          ref={inputArquivo}
          type="file"
          accept={ACEITA}
          onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
        />
      </div>

      {erro && (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      )}

      <Button className="w-full" disabled={ocupado} onClick={() => void enviar()}>
        {ocupado ? t("Agendando...") : t("Agendar mensagem")}
      </Button>

      <div className="space-y-2 border-t pt-3">
        <h3 className="text-sm font-medium">{t("Mensagens agendadas")}</h3>
        {agendadas.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("Nenhuma mensagem agendada nesta conversa.")}</p>
        ) : (
          <ul className="space-y-2" data-testid="lista-agendadas">
            {agendadas.map((a) => (
              <li key={a.id} className="rounded-md border p-2 text-sm">
                <p className="whitespace-pre-wrap break-words">{a.body}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>{formatar(a.send_at, idioma, fuso)}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5">{t(ROTULO_DO_STATUS[a.status])}</span>
                  {a.attachment_path && (
                    <button type="button" className="underline" onClick={() => void abrirAnexoDaAgendada(a.id)}>
                      {t("Ver anexo")}
                    </button>
                  )}
                  {a.status === STATUS_AGENDADA.agendada && (
                    <button
                      type="button"
                      className="ml-auto text-destructive"
                      aria-label={t("Cancelar mensagem agendada")}
                      title={t("Cancelar mensagem agendada")}
                      disabled={cancelar.isPending}
                      onClick={() => cancelar.mutate(a.id)}
                    >
                      <Trash size={14} aria-hidden />
                    </button>
                  )}
                </div>
                {a.status === STATUS_AGENDADA.falhou && a.error && (
                  <p className="mt-1 text-xs text-destructive">{a.error}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
