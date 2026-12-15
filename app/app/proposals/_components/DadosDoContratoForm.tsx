"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import type { DadosDoContrato, Parte } from "@/lib/propostas/estrutura";

export interface DadosDoContratoFormProps {
  contrato: DadosDoContrato;
  onChange(c: DadosDoContrato): void;
  desabilitado?: boolean;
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

/** As duas partes e a vigência do contrato. Grava junto com o "Salvar" do editor. */
export function DadosDoContratoForm({ contrato, onChange, desabilitado = false }: DadosDoContratoFormProps) {
  const t = useT();

  function parte(lado: "contratante" | "contratado", titulo: string) {
    return (
      <fieldset className="space-y-2 rounded-md border p-3">
        <legend className="px-1 text-sm font-semibold">{titulo}</legend>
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
