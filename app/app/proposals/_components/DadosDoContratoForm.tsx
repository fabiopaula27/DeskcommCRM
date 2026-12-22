"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { completarVazios } from "@/lib/propostas/contratante-do-contato";
import type { DadosDoContrato, Parte } from "@/lib/propostas/estrutura";

export interface DadosDoContratoFormProps {
  contrato: DadosDoContrato;
  onChange(c: DadosDoContrato): void;
  desabilitado?: boolean;
  /** Com o id, o bloco do contratante ganha o botão "Puxar dados do contato". */
  propostaId?: string;
}

const CAMPOS: ReadonlyArray<{ chave: keyof Parte; rotulo: string; max: number; tipo?: string }> = [
  { chave: "nome", rotulo: "Nome / Razão social", max: 200 },
  { chave: "documento", rotulo: "CNPJ/CPF", max: 40 },
  { chave: "endereco", rotulo: "Endereço", max: 300 },
  { chave: "cidade_uf", rotulo: "Cidade/UF", max: 120 },
  { chave: "cep", rotulo: "CEP", max: 20 },
  { chave: "telefone", rotulo: "Telefone", max: 40 },
  { chave: "email", rotulo: "E-mail", max: 200, tipo: "email" },
];

/** Só o contratante tem representante; o rótulo já diz de quem é. */
const CAMPOS_DO_REPRESENTANTE: ReadonlyArray<{ chave: keyof Parte; rotulo: string; max: number }> = [
  { chave: "representante_nome", rotulo: "Representante — Nome", max: 200 },
  { chave: "representante_cpf", rotulo: "Representante — CPF", max: 20 },
];

const CAMPOS_DO_CONTRATADO: ReadonlyArray<{ chave: keyof Parte; rotulo: string; max: number }> = [
  { chave: "nome_fantasia", rotulo: "Contratado — Nome fantasia", max: 200 },
];

/** As duas partes e a vigência do contrato. Grava junto com o "Salvar" do editor. */
export function DadosDoContratoForm({ contrato, onChange, desabilitado = false, propostaId }: DadosDoContratoFormProps) {
  const t = useT();
  const [puxando, setPuxando] = useState(false);
  // O valor MAIS RECENTE: a resposta chega depois de digitações que o clique não viu.
  const atual = useRef(contrato);
  useEffect(() => {
    atual.current = contrato;
  }, [contrato]);

  /** Completa só os campos vazios do contratante; o "Salvar" do editor é quem grava. */
  async function puxarDoContato() {
    if (!propostaId) return;
    setPuxando(true);
    try {
      const res = await fetch(`/api/v1/proposals/${propostaId}/dados-do-contato`, { credentials: "same-origin" });
      const corpo = (await res.json().catch(() => null)) as
        | { data?: { contratante?: Parte }; error?: { code?: string; message?: string } }
        | null;
      if (!res.ok || !corpo?.data?.contratante) {
        if (corpo?.error?.code === "sem_contato") toast.error(t("Esta proposta não tem contato vinculado"));
        else toast.error(corpo?.error?.message ?? t("Não foi possível puxar os dados do contato"));
        return;
      }
      const agora = atual.current;
      onChange({ ...agora, contratante: completarVazios(agora.contratante, corpo.data.contratante) });
      toast.success(t("Dados do contato preenchidos nos campos vazios"));
    } catch {
      toast.error(t("Não foi possível puxar os dados do contato"));
    } finally {
      setPuxando(false);
    }
  }

  /** Completa só os campos vazios do contratado com os dados da Organização. */
  async function puxarDaEmpresa() {
    if (!propostaId) return;
    setPuxando(true);
    try {
      const res = await fetch(`/api/v1/proposals/${propostaId}/dados-da-empresa`, { credentials: "same-origin" });
      const corpo = (await res.json().catch(() => null)) as
        | { data?: { contratado?: Parte }; error?: { message?: string } }
        | null;
      if (!res.ok || !corpo?.data?.contratado) {
        toast.error(corpo?.error?.message ?? t("Não foi possível puxar os dados da empresa"));
        return;
      }
      const agora = atual.current;
      onChange({ ...agora, contratado: completarVazios(agora.contratado, corpo.data.contratado) });
      toast.success(t("Dados da empresa preenchidos nos campos vazios"));
    } catch {
      toast.error(t("Não foi possível puxar os dados da empresa"));
    } finally {
      setPuxando(false);
    }
  }

  function parte(lado: "contratante" | "contratado", titulo: string) {
    return (
      <fieldset className="space-y-2 rounded-md border p-3">
        <legend className="px-1 text-sm font-semibold">{titulo}</legend>
        {propostaId ? (
          <div className="flex justify-end">
            {lado === "contratante" ? (
              <Button type="button" variant="outline" size="sm" disabled={desabilitado || puxando} onClick={puxarDoContato}>
                {t("Puxar dados do contato")}
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" disabled={desabilitado || puxando} onClick={puxarDaEmpresa}>
                {t("Puxar dados da empresa")}
              </Button>
            )}
          </div>
        ) : null}
        <div className="grid gap-2 sm:grid-cols-2">
          {CAMPOS.map((c) => {
            const id = `contrato-${lado}-${c.chave}`;
            return (
              <div key={c.chave} className="space-y-1">
                <Label htmlFor={id}>
                  {titulo} — {t(c.rotulo)}
                </Label>
                <Input
                  id={id}
                  type={c.tipo ?? "text"}
                  maxLength={c.max}
                  value={contrato[lado][c.chave]}
                  disabled={desabilitado}
                  onChange={(e) => onChange({ ...contrato, [lado]: { ...contrato[lado], [c.chave]: e.target.value } })}
                />
              </div>
            );
          })}
          {(lado === "contratante" ? CAMPOS_DO_REPRESENTANTE : CAMPOS_DO_CONTRATADO).map((c) => {
                const id = `contrato-${lado}-${c.chave}`;
                return (
                  <div key={c.chave} className="space-y-1">
                    <Label htmlFor={id}>{t(c.rotulo)}</Label>
                    <Input
                      id={id}
                      maxLength={c.max}
                      value={contrato[lado][c.chave] ?? ""}
                      disabled={desabilitado}
                      onChange={(e) => onChange({ ...contrato, [lado]: { ...contrato[lado], [c.chave]: e.target.value } })}
                    />
                  </div>
                );
              })}
        </div>
      </fieldset>
    );
  }

  return (
    <div className="space-y-3">
      {parte("contratante", t("Contratante"))}
      {parte("contratado", t("Contratado"))}
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="contrato-inicio">{t("Início do contrato")}</Label>
          <Input
            id="contrato-inicio"
            type="date"
            value={contrato.inicio ?? ""}
            disabled={desabilitado}
            onChange={(e) => onChange({ ...contrato, inicio: e.target.value || null })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="contrato-termino">{t("Término do contrato")}</Label>
          <Input
            id="contrato-termino"
            type="date"
            value={contrato.termino ?? ""}
            disabled={desabilitado}
            onChange={(e) => onChange({ ...contrato, termino: e.target.value || null })}
          />
        </div>
      </div>
    </div>
  );
}
