"use client";

/**
 * Aba "Anotações" da ficha do contato: o que a equipe sabe do lead (texto ou
 * áudio transcrito), tarefas para depois e o Resumo da IA — numa linha do
 * tempo com data e hora de cada registro.
 */
import { format } from "date-fns";
import { useMemo, useRef, useState } from "react";

import { FormularioDeTarefa } from "@/app/app/tasks/_components/FormularioDeTarefa";
import { TextoComNegrito } from "@/components/contacts/TextoComNegrito";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useUser } from "@/hooks/auth/AuthProvider";
import { AgendarComContato } from "./AgendarComContato";
import { Gravador } from "./Gravador";
import { useAnotacoes, useAudiosDaConversa, useResumoDoLead, type ResumoDoLead } from "@/hooks/contacts/useAnotacoes";
import { useUpdateContact } from "@/hooks/contacts/useUpdateContact";
import { useT } from "@/hooks/i18n/useT";
import { useTasks } from "@/hooks/tasks/useTasks";
import type { Anotacao } from "@/lib/contatos/anotacoes";
import { linhaDoTempo } from "@/lib/contatos/linha-do-tempo-das-anotacoes";
import type { NovaTarefa, Tarefa } from "@/lib/tarefas/tipos";
import { CalendarCheck, ChatCircle, ListChecks, Note, PencilSimple, Plus, Sparkle, Trash, UploadSimple } from "@/lib/ui/icons";

type Props = {
  contactId: string;
  /** Nome do contato, para o título do "Agendar com …". */
  nomeDoContato?: string;
  podeEscrever: boolean;
  /** Chave do campo personalizado "Resumo" do contato; `null` = sem botão de salvar. */
  campoResumo: string | null;
  camposAtuais: Record<string, unknown>;
};

const quando = (iso: string) => format(new Date(iso), "dd/MM/yyyy HH:mm");

export function AbaAnotacoes({ contactId, nomeDoContato = "", podeEscrever, campoResumo, camposAtuais }: Props) {
  const t = useT();
  const usuario = useUser();
  const notas = useAnotacoes(contactId);
  const tarefas = useTasks({ contact_id: contactId });
  const [tarefaAberta, setTarefaAberta] = useState(false);
  const [aberturas, setAberturas] = useState(0);
  const [audiosAbertos, setAudiosAbertos] = useState(false);
  const [agendarAberto, setAgendarAberto] = useState(false);

  const itens = useMemo(
    () => linhaDoTempo(notas.lista.data?.anotacoes ?? [], tarefas.tarefas ?? []),
    [notas.lista.data, tarefas.tarefas],
  );

  if (notas.lista.data && !notas.lista.data.disponivel) {
    return (
      <Card className="p-4 text-sm text-text-muted">
        {t("As anotações ainda não estão ativas nesta instalação.")} {notas.lista.data.motivo}
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {podeEscrever && (
        <Card className="space-y-3 p-4">
          <NovaAnotacao notas={notas} />
          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            <Button variant="outline" size="sm" onClick={() => setAudiosAbertos(true)}>
              <ChatCircle className="mr-1.5 h-4 w-4" aria-hidden /> {t("Usar áudio da conversa")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setAberturas((n) => n + 1);
                setTarefaAberta(true);
              }}
            >
              <Plus className="mr-1.5 h-4 w-4" aria-hidden /> {t("Nova tarefa")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setAgendarAberto(true)}>
              <CalendarCheck className="mr-1.5 h-4 w-4" aria-hidden /> {t("Agendar")}
            </Button>
          </div>
        </Card>
      )}

      <ResumoDaIA contactId={contactId} campoResumo={podeEscrever ? campoResumo : null} camposAtuais={camposAtuais} />

      <section aria-label={t("Linha do tempo das anotações")} className="space-y-2">
        {notas.lista.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : itens.length === 0 ? (
          <Card className="p-6 text-center text-sm text-text-muted">
            {t("Nenhuma anotação ainda. Registre o que você sabe deste lead por texto ou áudio.")}
          </Card>
        ) : (
          <ol className="space-y-2">
            {itens.map((item) =>
              item.tipo === "anotacao" ? (
                <li key={`a-${item.anotacao.id}`}>
                  <ItemDeAnotacao anotacao={item.anotacao} notas={notas} />
                </li>
              ) : (
                <li key={`t-${item.tarefa.id}`}>
                  <ItemDeTarefa tarefa={item.tarefa} />
                </li>
              ),
            )}
          </ol>
        )}
      </section>

      <AudiosDaConversa contactId={contactId} aberto={audiosAbertos} aoFechar={() => setAudiosAbertos(false)} notas={notas} />

      <FormularioDeTarefa
        key={aberturas}
        aberto={tarefaAberta}
        aoMudarAbertura={setTarefaAberta}
        tarefa={null}
        aoSalvar={(entrada: NovaTarefa) => tarefas.criarTarefa(entrada)}
        leadId={null}
        contactId={contactId}
        responsavelPadrao={usuario.id}
        ditarPorAudio
      />

      {agendarAberto && (
        <AgendarComContato
          contactId={contactId}
          nomeDoContato={nomeDoContato}
          aberto={agendarAberto}
          aoMudarAbertura={setAgendarAberto}
        />
      )}
    </div>
  );
}

type Notas = ReturnType<typeof useAnotacoes>;

function NovaAnotacao({ notas }: { notas: Notas }) {
  const t = useT();
  const [texto, setTexto] = useState("");
  const arquivoRef = useRef<HTMLInputElement>(null);
  const salvando = notas.criarTexto.isPending || notas.enviarAudio.isPending;

  return (
    <div className="space-y-2">
      <label htmlFor="nova-anotacao" className="flex items-center gap-1.5 text-sm font-medium">
        <Note className="h-4 w-4" aria-hidden /> {t("Nova anotação")}
      </label>
      <Textarea
        id="nova-anotacao"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        maxLength={5000}
        rows={3}
        placeholder={t("O que você sabe deste lead? Ex.: prefere contato depois das 18h.")}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={!texto.trim() || salvando}
          onClick={() => notas.criarTexto.mutate(texto.trim(), { onSuccess: () => setTexto("") })}
        >
          {t("Salvar anotação")}
        </Button>
        <Gravador aoGravar={(arquivo, duracao) => notas.enviarAudio.mutate({ arquivo, duracao })} desativado={salvando} />
        <Button variant="ghost" size="sm" disabled={salvando} onClick={() => arquivoRef.current?.click()}>
          <UploadSimple className="mr-1.5 h-4 w-4" aria-hidden /> {t("Enviar arquivo de áudio")}
        </Button>
        <input
          ref={arquivoRef}
          type="file"
          accept="audio/*"
          className="hidden"
          aria-label={t("Arquivo de áudio")}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) notas.enviarAudio.mutate({ arquivo: f, duracao: null });
            e.target.value = "";
          }}
        />
        {notas.enviarAudio.isPending && <span className="text-xs text-text-muted">{t("Salvando e transcrevendo o áudio…")}</span>}
      </div>
    </div>
  );
}

function ItemDeAnotacao({ anotacao: a, notas }: { anotacao: Anotacao; notas: Notas }) {
  const t = useT();
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(a.body ?? "");

  return (
    <Card className="space-y-2 p-3" data-testid="item-anotacao">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
        <time dateTime={a.criadaEm} className="font-medium text-text">{quando(a.criadaEm)}</time>
        <span>{a.autor?.nome ?? t("Equipe")}</span>
        <Badge variant="outline">{a.kind === "audio" ? (a.daConversa ? t("Áudio do lead") : t("Áudio")) : t("Texto")}</Badge>
        {a.editadaEm && <span>({t("editada")})</span>}
        {a.podeEditar && !editando && (
          <span className="ml-auto flex gap-1">
            <Button variant="ghost" size="sm" aria-label={t("Editar anotação")} onClick={() => { setTexto(a.body ?? ""); setEditando(true); }}>
              <PencilSimple className="h-4 w-4" aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("Apagar anotação")}
              onClick={() => window.confirm(t("Apagar esta anotação?")) && notas.apagar.mutate(a.id)}
            >
              <Trash className="h-4 w-4" aria-hidden />
            </Button>
          </span>
        )}
      </div>
      {a.audioUrl && <audio controls preload="none" src={a.audioUrl} className="h-9 w-full max-w-md" />}
      {editando ? (
        <div className="space-y-2">
          <Textarea value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={5000} rows={3} />
          <div className="flex gap-2">
            <Button size="sm" disabled={!texto.trim() || notas.editar.isPending} onClick={() => notas.editar.mutate({ id: a.id, body: texto.trim() }, { onSuccess: () => setEditando(false) })}>
              {t("Salvar")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditando(false)}>{t("Cancelar")}</Button>
          </div>
        </div>
      ) : a.body ? (
        <p className="whitespace-pre-wrap text-sm">{a.body}</p>
      ) : a.kind === "audio" ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-text-muted" data-testid="sem-transcricao">
          {a.status === "unavailable"
            ? t("Transcrição indisponível: a empresa não tem IA de áudio configurada.")
            : a.status === "pending"
              ? t("Transcrevendo…")
              : t("A transcrição falhou.")}
          {a.podeEditar && a.status !== "pending" && (
            <Button size="sm" variant="outline" disabled={notas.transcreverDeNovo.isPending} onClick={() => notas.transcreverDeNovo.mutate(a.id)}>
              {t("Tentar transcrever de novo")}
            </Button>
          )}
        </p>
      ) : null}
    </Card>
  );
}

const SITUACAO: Record<string, string> = { pending: "Pendente", in_progress: "Em andamento", done: "Concluída", cancelled: "Cancelada" };

function ItemDeTarefa({ tarefa }: { tarefa: Tarefa }) {
  const t = useT();
  return (
    <Card className="flex flex-wrap items-center gap-x-2 gap-y-1 p-3 text-sm" data-testid="item-tarefa">
      <time dateTime={tarefa.created_at} className="text-xs font-medium">{quando(tarefa.created_at)}</time>
      <ListChecks className="h-4 w-4 text-text-muted" aria-hidden />
      <span className={tarefa.status === "done" ? "line-through text-text-muted" : "font-medium"}>{tarefa.title}</span>
      {tarefa.due_date && <span className="text-xs text-text-muted">· {t("vence")} {quando(tarefa.due_date)}</span>}
      <Badge variant="outline" className="ml-auto">{t(SITUACAO[tarefa.status] ?? tarefa.status)}</Badge>
    </Card>
  );
}

function ResumoDaIA({ contactId, campoResumo, camposAtuais }: { contactId: string; campoResumo: string | null; camposAtuais: Record<string, unknown> }) {
  const t = useT();
  const gerar = useResumoDoLead(contactId);
  const salvar = useUpdateContact(contactId);
  const [resumo, setResumo] = useState<ResumoDoLead | null>(null);
  const [salvo, setSalvo] = useState(false);

  const pedir = () => {
    setSalvo(false);
    gerar.mutate(undefined, { onSuccess: setResumo });
  };

  return (
    <Card className="space-y-3 border-accent/40 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkle className="h-4 w-4 text-accent" aria-hidden />
        <h3 className="text-sm font-semibold">{t("Resumo da IA")}</h3>
        {resumo && <span className="text-xs text-text-muted">{t("Gerado em")} {quando(resumo.geradoEm)}</span>}
        <Button size="sm" className="ml-auto" disabled={gerar.isPending} onClick={pedir}>
          {gerar.isPending ? t("Gerando…") : resumo ? t("Gerar de novo") : t("Gerar resumo")}
        </Button>
      </div>
      {resumo ? (
        <>
          <div className="whitespace-pre-wrap text-sm" data-testid="texto-do-resumo"><TextoComNegrito texto={resumo.texto} /></div>
          {campoResumo && !resumo.semDados && (
            <Button
              size="sm"
              variant="outline"
              disabled={salvar.isPending || salvo}
              onClick={() =>
                salvar.mutate(
                  { custom_fields: { ...camposAtuais, [campoResumo]: resumo.texto } },
                  { onSuccess: () => setSalvo(true) },
                )
              }
            >
              {salvo ? t("Salvo no campo Resumo") : t("Salvar no campo Resumo")}
            </Button>
          )}
        </>
      ) : (
        <p className="text-sm text-text-muted">
          {t("Junta a ficha, as anotações, as tarefas, o funil, os agendamentos e a conversa num texto curto.")}
        </p>
      )}
    </Card>
  );
}

function AudiosDaConversa({ contactId, aberto, aoFechar, notas }: { contactId: string; aberto: boolean; aoFechar: () => void; notas: Notas }) {
  const t = useT();
  const audios = useAudiosDaConversa(contactId, aberto);
  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && aoFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Áudios que o lead mandou")}</DialogTitle>
        </DialogHeader>
        {audios.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : !audios.data?.length ? (
          <p className="text-sm text-text-muted">{t("Este lead ainda não mandou áudio pelo WhatsApp.")}</p>
        ) : (
          <ul className="max-h-96 space-y-2 overflow-y-auto">
            {audios.data.map((a) => (
              <li key={a.id} className="flex items-start gap-3 rounded-md border border-border p-2">
                <div className="min-w-0 flex-1 text-sm">
                  <div className="text-xs font-medium">{quando(a.enviadoEm)}</div>
                  <div className="truncate text-text-muted">{a.trecho ?? t("(ainda sem transcrição)")}</div>
                </div>
                <Button
                  size="sm"
                  disabled={!a.temArquivo || notas.usarAudioDaConversa.isPending}
                  onClick={() => notas.usarAudioDaConversa.mutate(a.id, { onSuccess: aoFechar })}
                >
                  {a.temArquivo ? t("Virar anotação") : t("Arquivo expirado")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
