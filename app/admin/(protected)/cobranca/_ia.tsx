"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

export interface ProvedorDaIa {
  id: string;
  rotulo: string;
  modelos: Array<{ model_id: string; display_name: string }>;
}

/**
 * A aba IA (spec 2026-12-29-ia-padrao-da-organizacao): o provedor + modelo que
 * os agentes no "Padrão da organização" usam, pagos pelos tokens do plano.
 * Só aparecem provedores com chave NA INSTALAÇÃO.
 */
export function IaPadraoDasEmpresas({
  provedores,
  atual,
}: {
  provedores: ProvedorDaIa[];
  atual: { provider: string; model: string } | null;
}) {
  const t = useT();
  const router = useRouter();
  const [provider, setProvider] = useState(atual?.provider ?? "");
  const [model, setModel] = useState(atual?.model ?? "");
  const [ocupado, setOcupado] = useState(false);
  const modelos = provedores.find((p) => p.id === provider)?.modelos ?? [];

  async function salvar() {
    setOcupado(true);
    try {
      await apiClient.put("/api/v1/admin/cobranca/ia", { provider, model });
      toast.success(t("IA padrão salva."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setOcupado(false);
    }
  }

  async function apagar() {
    setOcupado(true);
    try {
      await apiClient.delete("/api/v1/admin/cobranca/ia");
      setProvider("");
      setModel("");
      toast.success(t("IA padrão removida."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Card className="max-w-2xl space-y-4 p-6">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{t("IA padrão das empresas")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Usada pelos agentes marcados como 'Padrão da organização' e paga pelos tokens do plano.")}
        </p>
      </div>
      {provedores.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("Nenhuma empresa de IA tem chave nesta instalação. Cole uma chave acima, em Chaves de IA da instalação, para poder escolher a IA padrão.")}
        </p>
      ) : (
        <>
          <div className="space-y-1">
            <Label htmlFor="ia-padrao-provedor">{t("Empresa de IA")}</Label>
            <Select
              value={provider}
              onValueChange={(v) => {
                setProvider(v);
                setModel("");
              }}
            >
              <SelectTrigger id="ia-padrao-provedor" className="w-72">
                <SelectValue placeholder={t("Escolha a empresa de IA")} />
              </SelectTrigger>
              <SelectContent>
                {provedores.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.rotulo}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ia-padrao-modelo">{t("Modelo")}</Label>
            <Select value={model} onValueChange={setModel} disabled={!provider}>
              <SelectTrigger id="ia-padrao-modelo" className="w-72">
                <SelectValue placeholder={t("Escolha o modelo")} />
              </SelectTrigger>
              <SelectContent>
                {modelos.map((m) => (
                  <SelectItem key={m.model_id} value={m.model_id}>
                    {m.display_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={ocupado || !provider || !model} onClick={() => void salvar()}>
              {t("Salvar IA padrão")}
            </Button>
            {atual && (
              <Button variant="outline" disabled={ocupado} onClick={() => void apagar()}>
                {t("Remover IA padrão")}
              </Button>
            )}
          </div>
          {atual && (
            <p className="text-xs text-muted-foreground">
              {t("Sem IA padrão, os agentes no padrão da organização param de responder e a empresa recebe um aviso.")}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

/** Uma linha por provedor com chave de plataforma — só os 4 últimos, nunca a chave. */
export interface ChaveDeIaNaTela {
  provider: string;
  rotulo: string;
  naTela: boolean;
  ultimos4: string | null;
  noServidor: boolean;
  ilegivel: boolean;
}

/**
 * "Chaves de IA da instalação" (spec 2026-12-29-chaves-de-ia-na-tela): colar a
 * chave aqui vale para tudo que usa a chave da instalação, sem reimplantar. A
 * chave é testada no provedor antes de ser guardada (cifrada).
 */
export function ChavesDeIaDaInstalacao({
  chaves,
  providerDaIaPadrao,
}: {
  chaves: ChaveDeIaNaTela[];
  providerDaIaPadrao: string | null;
}) {
  const t = useT();
  return (
    <Card className="max-w-2xl space-y-4 p-6">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{t("Chaves de IA da instalação")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Pagam a IA de todas as empresas desta instalação. A chave colada aqui vale na hora, sem reimplantar, e vence a do servidor.")}
        </p>
      </div>
      <ul className="divide-y">
        {chaves.map((c) => (
          <LinhaDaChave key={c.provider} chave={c} ehDaIaPadrao={c.provider === providerDaIaPadrao} />
        ))}
      </ul>
    </Card>
  );
}

function LinhaDaChave({ chave, ehDaIaPadrao }: { chave: ChaveDeIaNaTela; ehDaIaPadrao: boolean }) {
  const t = useT();
  const router = useRouter();
  const [trocando, setTrocando] = useState(false);
  const [valor, setValor] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const url = `/api/v1/admin/cobranca/ia/chaves/${chave.provider}`;
  const editando = !chave.naTela || trocando;

  async function salvar() {
    setOcupado(true);
    try {
      await apiClient.put(url, { api_key: valor.trim() });
      setValor("");
      setTrocando(false);
      toast.success(t("Chave testada e salva."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setOcupado(false);
    }
  }

  async function remover() {
    const aviso = ehDaIaPadrao
      ? t("Esta é a empresa da IA padrão. Sem chave no servidor, os agentes no padrão vão parar. Remover mesmo assim?")
      : t("Remover a chave desta empresa de IA?");
    if (!window.confirm(aviso)) return;
    setOcupado(true);
    try {
      await apiClient.delete(url);
      toast.success(t("Chave removida."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setOcupado(false);
    }
  }

  const idDoCampo = `chave-de-ia-${chave.provider}`;
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={idDoCampo} className="font-medium">
          {chave.rotulo}
        </Label>
        {chave.naTela && !trocando && (
          <div className="flex items-center gap-2">
            <code className="rounded-md bg-muted px-2 py-1 text-xs">{`••••${chave.ultimos4 ?? ""}`}</code>
            <Button size="sm" variant="outline" disabled={ocupado} onClick={() => setTrocando(true)}>
              {t("Trocar")}
            </Button>
            <Button size="sm" variant="outline" disabled={ocupado} onClick={() => void remover()}>
              {t("Remover")}
            </Button>
          </div>
        )}
      </div>
      {editando && (
        <div className="flex flex-wrap gap-2">
          <Input
            id={idDoCampo}
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="w-80"
            placeholder={t("Colar a chave…")}
            value={valor}
            onChange={(e) => setValor(e.target.value)}
          />
          <Button disabled={ocupado || valor.trim() === ""} onClick={() => void salvar()}>
            {ocupado ? t("Testando…") : t("Salvar")}
          </Button>
          {trocando && (
            <Button
              variant="ghost"
              disabled={ocupado}
              onClick={() => {
                setTrocando(false);
                setValor("");
              }}
            >
              {t("Cancelar")}
            </Button>
          )}
        </div>
      )}
      {chave.ilegivel && (
        <p className="text-xs text-destructive">{t("Não foi possível ler a chave salva — salve de novo.")}</p>
      )}
      {!chave.naTela && chave.noServidor && (
        <p className="text-xs text-muted-foreground">{t("Hoje vale a chave do servidor. A colada aqui passa a valer no lugar dela.")}</p>
      )}
    </li>
  );
}
