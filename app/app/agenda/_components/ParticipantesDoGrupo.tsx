"use client";

import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { Plus, X } from "@/lib/ui/icons";

export interface ContatoParticipante {
  id: string;
  nome: string;
  /** `null` = a ficha não tem e-mail: o convite do Google não chega. */
  email: string | null;
}
export interface UsuarioParticipante {
  id: string;
  nome: string;
}
export interface ParticipantesDoGrupoValor {
  contatos: ContatoParticipante[];
  usuarios: UsuarioParticipante[];
}

/** Teto do corpo da rota (`extra_contact_ids` e `team_user_ids`, 20 cada). */
export const MAXIMO_DE_PARTICIPANTES = 20;

type Painel = "contato" | "usuario" | null;

/**
 * "Participantes (opcional)" do Novo agendamento — reunião em grupo.
 *
 * Contatos vêm da mesma busca do "Quem será atendido"
 * (`/api/v1/agenda/vinculos?q=`); a equipe vem da lista que a tela já carrega
 * (`equipe`), sem rota nova. O contato PRINCIPAL nunca é oferecido: a rota o
 * recusa como extra e a tela não deve deixar chegar lá.
 */
export function ParticipantesDoGrupo({
  value,
  onChange,
  principalId,
  equipe = [],
}: {
  value: ParticipantesDoGrupoValor;
  onChange: (v: ParticipantesDoGrupoValor) => void;
  principalId: string;
  equipe?: UsuarioParticipante[];
}) {
  const t = useT();
  const idDaLista = useId();
  const [painel, setPainel] = useState<Painel>(null);
  const [busca, setBusca] = useState("");
  const termo = busca.trim();

  const lista = useQuery({
    queryKey: ["agenda", "vinculos", "participantes", termo],
    enabled: painel === "contato",
    queryFn: async () =>
      (
        await apiClient.get<{
          data: { contacts: Array<{ id: string; name: string; email?: string | null }> };
        }>(`/api/v1/agenda/vinculos?${new URLSearchParams(termo ? { q: termo } : {})}`)
      ).data,
  });

  const jaNoGrupo = new Set(value.contatos.map((c) => c.id));
  const contatosOferecidos = (lista.data?.contacts ?? []).filter(
    (c) => c.id !== principalId && !jaNoGrupo.has(c.id),
  );
  const usuariosJa = new Set(value.usuarios.map((u) => u.id));
  const usuariosOferecidos = equipe.filter((u) => !usuariosJa.has(u.id));
  const cheioDeContatos = value.contatos.length >= MAXIMO_DE_PARTICIPANTES;
  const cheioDeUsuarios = value.usuarios.length >= MAXIMO_DE_PARTICIPANTES;

  function fechar() {
    setPainel(null);
    setBusca("");
  }

  return (
    <section className="lg:col-span-2" data-testid="participantes-do-grupo" aria-label={t("Participantes")}>
      <p className="text-sm font-medium">
        {t("Participantes")} <span className="font-normal opacity-70">({t("opcional")})</span>
      </p>
      <p className="mt-1 text-xs text-text-muted">
        {t("Cada participante recebe o convite e fica na reunião. Só o contato principal tem o horário reservado na agenda do atendente.")}
      </p>

      {value.contatos.length + value.usuarios.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5" data-testid="participantes-chips">
          {value.contatos.map((c) => (
            <li
              key={`c-${c.id}`}
              className="flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs"
            >
              <span>
                {c.nome}
                {c.email ? <span className="ml-1 opacity-70">{c.email}</span> : null}
              </span>
              {!c.email ? (
                <span role="note" className="text-warning-fg">
                  {t("sem e-mail — não receberá convite")}
                </span>
              ) : null}
              <button
                type="button"
                aria-label={`${t("Remover")} ${c.nome}`}
                onClick={() => onChange({ ...value, contatos: value.contatos.filter((x) => x.id !== c.id) })}
              >
                <X aria-hidden className="size-3" />
              </button>
            </li>
          ))}
          {value.usuarios.map((u) => (
            <li
              key={`u-${u.id}`}
              className="flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs"
            >
              <span>
                {u.nome} <span className="opacity-70">({t("equipe")})</span>
              </span>
              <button
                type="button"
                aria-label={`${t("Remover")} ${u.nome}`}
                onClick={() => onChange({ ...value, usuarios: value.usuarios.filter((x) => x.id !== u.id) })}
              >
                <X aria-hidden className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={cheioDeContatos}
          aria-expanded={painel === "contato"}
          aria-controls={idDaLista}
          onClick={() => (painel === "contato" ? fechar() : (setBusca(""), setPainel("contato")))}
          className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs hover:border-border-strong"
        >
          <Plus aria-hidden className="size-3" /> {t("Contato")}
        </button>
        <button
          type="button"
          disabled={cheioDeUsuarios}
          aria-expanded={painel === "usuario"}
          aria-controls={idDaLista}
          onClick={() => (painel === "usuario" ? fechar() : (setBusca(""), setPainel("usuario")))}
          className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs hover:border-border-strong"
        >
          <Plus aria-hidden className="size-3" /> {t("Usuário da equipe")}
        </button>
      </div>

      {painel ? (
        <div id={idDaLista} className="mt-2 rounded-md border border-border bg-surface p-2">
          {painel === "contato" ? (
            <>
              <input
                type="search"
                autoComplete="off"
                autoFocus
                aria-label={t("Buscar contato")}
                placeholder={t("Buscar contato")}
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                className="w-full rounded-md border border-border bg-surface p-2 text-sm outline-hidden focus:border-border-strong"
              />
              <ul role="listbox" aria-label={t("Contatos")} className="mt-1 max-h-48 overflow-y-auto">
                {contatosOferecidos.map((c) => (
                  <li key={c.id} role="option" aria-selected={false}>
                    <button
                      type="button"
                      className="w-full px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
                      onClick={() => {
                        onChange({
                          ...value,
                          contatos: [...value.contatos, { id: c.id, nome: c.name, email: c.email ?? null }],
                        });
                        fechar();
                      }}
                    >
                      {c.name}
                    </button>
                  </li>
                ))}
              </ul>
              {!lista.isLoading && contatosOferecidos.length === 0 ? (
                <p className="px-2 py-1 text-xs text-text-muted">{t("Nenhum contato encontrado.")}</p>
              ) : null}
            </>
          ) : (
            <>
              <ul role="listbox" aria-label={t("Equipe")} className="max-h-48 overflow-y-auto">
                {usuariosOferecidos.map((u) => (
                  <li key={u.id} role="option" aria-selected={false}>
                    <button
                      type="button"
                      className="w-full px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
                      onClick={() => {
                        onChange({ ...value, usuarios: [...value.usuarios, { id: u.id, nome: u.nome }] });
                        fechar();
                      }}
                    >
                      {u.nome}
                    </button>
                  </li>
                ))}
              </ul>
              {usuariosOferecidos.length === 0 ? (
                <p className="px-2 py-1 text-xs text-text-muted">{t("Nenhum membro da equipe disponível.")}</p>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
