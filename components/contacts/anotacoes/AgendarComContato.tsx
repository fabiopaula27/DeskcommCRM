"use client";

/**
 * "Agendar" na ficha do contato: serviço (presencial/online pelo tipo de local
 * do serviço), data, hora, duração e observação — à mão ou ditado. Salva pela
 * rota de agenda que já existe, que confere conflito de horário e gera o Meet
 * nos serviços online quando o Google Agenda está conectado.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { randomId } from "@/lib/random-id";
import { escolherServico, modalidadeDoServico, type ServicoDaAgenda } from "@/lib/contatos/rascunho-por-audio";

import { DitarPorAudio } from "./DitarPorAudio";

type Servico = ServicoDaAgenda & { duration_minutes: number | null };

export function AgendarComContato({
  contactId,
  nomeDoContato,
  aberto,
  aoMudarAbertura,
}: {
  contactId: string;
  nomeDoContato: string;
  aberto: boolean;
  aoMudarAbertura: (v: boolean) => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const servicos = useQuery({
    queryKey: ["agenda-tipos"],
    enabled: aberto,
    queryFn: async () => (await apiClient.get<{ data: Servico[] }>("/api/v1/agenda/tipos")).data.filter((s) => s.is_active),
  });
  const [servicoId, setServicoId] = useState("");
  const [dia, setDia] = useState("");
  const [hora, setHora] = useState("");
  const [duracao, setDuracao] = useState<number | "">("");
  const [titulo, setTitulo] = useState("");
  const [observacao, setObservacao] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  // A chave acompanha o PEDIDO: o mesmo pedido repetido (duplo clique, rede
  // instável) não marca duas vezes; mudar um campo é outro pedido.
  const pedido = useRef<{ corpo: string; chave: string } | null>(null);

  const lista = servicos.data ?? [];
  const escolhido = lista.find((s) => s.id === servicoId) ?? null;

  async function agendar() {
    if (!servicoId || !dia || !hora) return;
    setSalvando(true);
    try {
      const corpo = {
        event_type_id: servicoId,
        starts_at: new Date(`${dia}T${hora}:00`).toISOString(),
        contact_id: contactId,
        ...(titulo.trim() ? { title: titulo.trim() } : {}),
        ...(observacao.trim() ? { notes: observacao.trim() } : {}),
        ...(duracao ? { duration_minutes: Number(duracao) } : {}),
      };
      const assinatura = JSON.stringify(corpo);
      if (pedido.current?.corpo !== assinatura) pedido.current = { corpo: assinatura, chave: randomId() };
      await apiClient.post("/api/v1/agenda/agendamentos", corpo, { idempotencyKey: pedido.current.chave });
      toast.success(t("Agendado."));
      qc.invalidateQueries({ queryKey: ["agenda"] });
      aoMudarAbertura(false);
    } catch (e) {
      showApiError(e);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={aberto} onOpenChange={aoMudarAbertura}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("Agendar com")} {nomeDoContato}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <DitarPorAudio
            contactId={contactId}
            tipo="agendamento"
            onRascunho={(c) => {
              if (c.titulo) setTitulo(c.titulo);
              if (c.data) setDia(c.data);
              if (c.hora) setHora(c.hora);
              if (c.duracaoMin) setDuracao(c.duracaoMin);
              if (c.observacao) setObservacao(c.observacao);
              const s = escolherServico(lista, c.modalidade ?? null, c.servicoDito ?? null);
              if (s) {
                setServicoId(s.id);
                setAviso(null);
              } else if (c.modalidade) {
                setAviso(
                  c.modalidade === "online"
                    ? t("Não há serviço online na agenda. Escolha um serviço ou crie um em Configurações › Agenda.")
                    : t("Não há serviço presencial na agenda. Escolha um serviço ou crie um em Configurações › Agenda."),
                );
              }
            }}
          />

          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">{t("Serviço")}</legend>
            {servicos.isLoading ? (
              <p className="text-sm text-text-muted">{t("Carregando…")}</p>
            ) : lista.length === 0 ? (
              <p className="text-sm text-destructive">{t("A agenda ainda não tem serviços. Crie em Configurações › Agenda.")}</p>
            ) : (
              <div className="grid gap-1.5">
                {lista.map((s) => {
                  const m = modalidadeDoServico(s.location_kind);
                  return (
                    <label key={s.id} className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm has-[:checked]:border-accent">
                      <input
                        type="radio"
                        name="servico"
                        value={s.id}
                        checked={servicoId === s.id}
                        onChange={() => {
                          setServicoId(s.id);
                          setAviso(null);
                        }}
                      />
                      <span className="flex-1">{s.name}</span>
                      {m ? <span className="text-xs text-text-muted">{m === "online" ? t("Online") : t("Presencial")}</span> : null}
                    </label>
                  );
                })}
              </div>
            )}
            {aviso && <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">{aviso}</p>}
          </fieldset>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ag-dia">{t("Data")}</Label>
              <Input id="ag-dia" type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ag-hora">{t("Hora")}</Label>
              <Input id="ag-hora" type="time" value={hora} onChange={(e) => setHora(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ag-dur">{t("Duração (min)")}</Label>
              <Input
                id="ag-dur"
                type="number"
                min={5}
                max={600}
                placeholder={escolhido?.duration_minutes ? String(escolhido.duration_minutes) : "30"}
                value={duracao}
                onChange={(e) => setDuracao(e.target.value ? Number(e.target.value) : "")}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ag-titulo">{t("Assunto")}</Label>
            <Input id="ag-titulo" value={titulo} maxLength={200} onChange={(e) => setTitulo(e.target.value)} placeholder={t("Ex.: fechar a proposta")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ag-obs">{t("Observação")}</Label>
            <Textarea id="ag-obs" rows={2} maxLength={2000} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => aoMudarAbertura(false)}>
            {t("Cancelar")}
          </Button>
          <Button disabled={!servicoId || !dia || !hora || salvando} onClick={agendar}>
            {salvando ? t("Agendando…") : t("Agendar")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
