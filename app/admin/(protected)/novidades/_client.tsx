"use client";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { TIPOS_DE_NOVIDADE, type Novidade, type TipoDeNovidade } from "@/lib/novidades/schema";

const API = "/api/v1/admin/novidades";

type Form = { tipo: TipoDeNovidade; titulo: string; resumo: string; itens: string };
const VAZIO: Form = { tipo: "funcao", titulo: "", resumo: "", itens: "" };

async function mensagemDeErro(res: Response, padrao: string): Promise<string> {
  try {
    const corpo = await res.json();
    return corpo?.error?.message ?? padrao;
  } catch {
    return padrao;
  }
}

export function NovidadesClient() {
  const t = useT();
  const [lista, setLista] = useState<Novidade[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Form>(VAZIO);
  const [editando, setEditando] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [apagando, setApagando] = useState<Novidade | null>(null);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch(API);
      if (!res.ok) throw new Error(await mensagemDeErro(res, "falha"));
      const corpo = await res.json();
      setLista(corpo.data ?? []);
    } catch {
      toast.error(t("Não deu para carregar as novidades."));
    } finally {
      setCarregando(false);
    }
  }, [t]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setEnviando(true);
    try {
      const res = await fetch(editando ? `${API}/${editando}` : API, {
        method: editando ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        toast.error(await mensagemDeErro(res, t("Não deu para salvar. Tente de novo em instantes.")));
        return;
      }
      toast.success(editando ? t("Novidade atualizada.") : t("Novidade publicada."));
      setForm(VAZIO);
      setEditando(null);
      await carregar();
    } catch {
      toast.error(t("Não deu para salvar. Tente de novo em instantes."));
    } finally {
      setEnviando(false);
    }
  }

  async function apagar(n: Novidade) {
    setApagando(null);
    try {
      const res = await fetch(`${API}/${n.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error(await mensagemDeErro(res, t("Não deu para apagar.")));
        return;
      }
      toast.success(t("Novidade apagada."));
      if (editando === n.id) {
        setEditando(null);
        setForm(VAZIO);
      }
      await carregar();
    } catch {
      toast.error(t("Não deu para apagar."));
    }
  }

  function editar(n: Novidade) {
    setEditando(n.id);
    setForm({ tipo: n.tipo, titulo: n.titulo, resumo: n.resumo, itens: n.itens.join("\n") });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Novidades")}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t("Avisos de funções novas e correções para todas as empresas")}
        </p>
      </div>

      <form onSubmit={enviar} className="space-y-4 rounded-lg border p-4 max-w-2xl">
        <h2 className="font-medium">{editando ? t("Editar") : t("Nova novidade")}</h2>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("Tipo")}</legend>
          <div className="flex gap-4">
            {TIPOS_DE_NOVIDADE.map((tipo) => (
              <label key={tipo} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="tipo"
                  checked={form.tipo === tipo}
                  onChange={() => setForm({ ...form, tipo })}
                />
                {tipo === "funcao" ? t("Nova função") : t("Correção")}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="space-y-1">
          <label htmlFor="nov-titulo" className="text-sm font-medium">{t("Título")}</label>
          <Input
            id="nov-titulo"
            value={form.titulo}
            maxLength={120}
            required
            onChange={(e) => setForm({ ...form, titulo: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="nov-resumo" className="text-sm font-medium">{t("Resumo")}</label>
          <Textarea
            id="nov-resumo"
            value={form.resumo}
            maxLength={280}
            required
            onChange={(e) => setForm({ ...form, resumo: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="nov-itens" className="text-sm font-medium">{t("Itens (um por linha)")}</label>
          <Textarea
            id="nov-itens"
            value={form.itens}
            rows={4}
            onChange={(e) => setForm({ ...form, itens: e.target.value })}
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={enviando}>
            {editando ? t("Salvar") : t("Publicar")}
          </Button>
          {editando && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setEditando(null);
                setForm(VAZIO);
              }}
            >
              {t("Cancelar")}
            </Button>
          )}
        </div>
      </form>

      <ul className="space-y-3 max-w-2xl">
        {carregando && <li className="text-sm text-muted-foreground">{t("Carregando...")}</li>}
        {lista.map((n) => (
          <li key={n.id} className="rounded-lg border p-4 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">{n.tipo === "funcao" ? t("Novas funções") : t("Correções")}</p>
                <p className="font-medium">{n.titulo}</p>
                <p className="text-sm text-muted-foreground">{n.resumo}</p>
              </div>
              <div className="flex gap-2 shrink-0">
                <Button type="button" size="sm" variant="outline" onClick={() => editar(n)}>
                  {t("Editar")}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setApagando(n)}>
                  {t("Apagar")}
                </Button>
              </div>
            </div>
            {n.itens.length > 0 && (
              <ul className="list-disc pl-5 text-sm">
                {n.itens.map((i, idx) => (
                  <li key={idx}>{i}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>

      <AlertDialog open={apagando !== null} onOpenChange={(o) => !o && setApagando(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Apagar")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Apagar esta novidade? Ela some para todas as empresas.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => apagando && void apagar(apagando)}>
              {t("Apagar")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
