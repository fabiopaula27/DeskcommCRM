"use client";
import { useId, useState } from "react";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";

export type OpcaoCombobox = { chave: number; rotulo: string };

/**
 * Seleção múltipla com busca: campo fechado com cara de select; o painel abre
 * com a busca no topo e a lista logo abaixo. Escolher não fecha o painel;
 * clicar de novo desmarca. Os escolhidos viram chips removíveis.
 */
export function ComboboxMulti({
  id,
  rotulo,
  placeholder,
  rotuloBusca,
  ajuda,
  desabilitado,
  opcoes,
  carregando,
  erro,
  vazio,
  busca,
  onBusca,
  valores,
  rotuloDoValor,
  onChange,
}: {
  id: string;
  rotulo: string;
  placeholder: string;
  rotuloBusca: string;
  ajuda?: string;
  desabilitado?: boolean;
  opcoes: OpcaoCombobox[];
  carregando?: boolean;
  erro?: string | null;
  vazio: string;
  busca: string;
  onBusca: (v: string) => void;
  valores: number[];
  rotuloDoValor: (c: number) => string;
  onChange: (v: number[]) => void;
}) {
  const t = useT();
  const listaId = useId();
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const alternar = (c: number) =>
    onChange(valores.includes(c) ? valores.filter((x) => x !== c) : [...valores, c]);
  const ativoReal = Math.min(ativo, Math.max(opcoes.length - 1, 0));
  const idOpcao = (i: number) => `${listaId}-op-${i}`;

  return (
    <div>
      <Label htmlFor={id}>{rotulo}</Label>
      <Popover
        open={aberto && !desabilitado}
        onOpenChange={(v) => {
          setAberto(v);
          setAtivo(0);
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            role="combobox"
            aria-expanded={aberto && !desabilitado}
            aria-haspopup="listbox"
            aria-controls={aberto ? listaId : undefined}
            disabled={desabilitado}
            className="mt-1 flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 text-sm text-muted-foreground ring-offset-background focus:ring-1 focus:ring-ring focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="line-clamp-1 text-left">
              {valores.length > 0 ? `${valores.length} ${t("selecionado(s)")}` : placeholder}
            </span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 p-0">
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
            <input
              autoFocus
              value={busca}
              onChange={(e) => {
                onBusca(e.target.value);
                setAtivo(0);
              }}
              placeholder={rotuloBusca}
              aria-label={rotuloBusca}
              aria-controls={listaId}
              aria-activedescendant={opcoes.length ? idOpcao(ativoReal) : undefined}
              autoComplete="off"
              className="h-10 w-full bg-transparent text-sm outline-hidden placeholder:text-muted-foreground"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setAtivo(Math.min(ativoReal + 1, opcoes.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setAtivo(Math.max(ativoReal - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const o = opcoes[ativoReal];
                  if (o) alternar(o.chave);
                }
              }}
            />
          </div>
          <ul
            id={listaId}
            role="listbox"
            aria-multiselectable="true"
            aria-label={rotulo}
            className="max-h-64 overflow-y-auto p-1"
          >
            {carregando ? (
              <li className="px-2 py-3 text-center text-sm text-muted-foreground">{t("Buscando...")}</li>
            ) : erro ? (
              <li className="px-2 py-3 text-center text-sm text-destructive">{erro}</li>
            ) : opcoes.length === 0 ? (
              <li className="px-2 py-3 text-center text-sm text-muted-foreground">{vazio}</li>
            ) : (
              opcoes.map((o, i) => {
                const selecionado = valores.includes(o.chave);
                return (
                  <li
                    key={o.chave}
                    id={idOpcao(i)}
                    role="option"
                    aria-selected={selecionado}
                    onMouseEnter={() => setAtivo(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => alternar(o.chave)}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm",
                      i === ativoReal && "bg-accent text-accent-foreground",
                      selecionado && "font-medium",
                    )}
                  >
                    <Check
                      className={cn("h-4 w-4 shrink-0", selecionado ? "opacity-100" : "opacity-0")}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{o.rotulo}</span>
                  </li>
                );
              })
            )}
          </ul>
        </PopoverContent>
      </Popover>
      {ajuda && <p className="mt-1 text-xs text-muted-foreground">{ajuda}</p>}
      {erro && !aberto && <p className="mt-1 text-xs text-destructive">{erro}</p>}
      {valores.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1">
          {valores.map((c) => (
            <li key={c}>
              <button
                type="button"
                className="rounded-md border bg-muted/30 px-2 py-0.5 text-xs"
                onClick={() => onChange(valores.filter((x) => x !== c))}
                aria-label={`${t("Remover")} ${rotuloDoValor(c)}`}
              >
                {rotuloDoValor(c)} ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
