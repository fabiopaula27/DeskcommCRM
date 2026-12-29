"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { mensagemDoErro } from "./_erro";

/** Endereço da API do Sistema Receita: vem pré-preenchido na integração. */
export const URL_PADRAO_DA_API_RECEITA = "https://apireceita.gestordaweb.com.br";
/** Onde o usuário compra créditos e gera a chave da API. */
export const URL_DO_PAINEL_RECEITA = "https://appcnpj.gestordaweb.com.br/";

export type ConfigReceita = {
  configurado: boolean;
  base_url: string | null;
  api_key_last4: string | null;
  last_check_at?: string | null;
  last_check_error?: string | null;
  creditos_restantes?: number | null;
  creditos_lidos_em?: string | null;
};

/** Integração com o Sistema Receita: URL base + chave (cifrada no servidor; só os 4 últimos voltam). */
export function ConfigReceitaDialog({
  aberto,
  onAbertoChange,
  config,
  onMudou,
}: {
  aberto: boolean;
  onAbertoChange: (v: boolean) => void;
  config: ConfigReceita | null;
  onMudou: () => Promise<unknown> | void;
}) {
  const t = useT();
  return (
    <Dialog open={aberto} onOpenChange={onAbertoChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Configurar integração")}</DialogTitle>
          <DialogDescription>
            {t("Endereço e chave da API do Sistema Receita. A chave fica cifrada no servidor.")}
          </DialogDescription>
        </DialogHeader>
        {/* Remonta a cada abertura com os valores gravados. */}
        {aberto && (
          <FormularioDaIntegracao
            config={config}
            onMudou={onMudou}
            onFechar={() => onAbertoChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function FormularioDaIntegracao({
  config,
  onMudou,
  onFechar,
}: {
  config: ConfigReceita | null;
  onMudou: () => Promise<unknown> | void;
  onFechar: () => void;
}) {
  const t = useT();
  const [baseUrl, setBaseUrl] = useState(config?.base_url ?? URL_PADRAO_DA_API_RECEITA);
  const [chave, setChave] = useState("");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmandoRemocao, setConfirmandoRemocao] = useState(false);
  const configurado = !!config?.configurado;

  async function executar(acao: () => Promise<string | null>) {
    setBusy(true);
    setErro(null);
    setAviso(null);
    try {
      const msg = await acao();
      await onMudou();
      if (msg) setAviso(msg);
    } catch (e) {
      setErro(mensagemDoErro(e, t("Não foi possível concluir a operação. Confira a conexão e tente de novo.")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void executar(async () => {
          await apiClient.put("/api/v1/prospecting/receita/config", {
            base_url: baseUrl.trim(),
            ...(chave ? { api_key: chave } : {}),
          });
          setChave("");
          return t("Integração salva e conexão confirmada.");
        });
      }}
    >
      <div>
        <Label htmlFor="receita-base-url">{t("URL base da API")}</Label>
        <Input
          id="receita-base-url"
          className="mt-1"
          type="url"
          autoComplete="off"
          placeholder="https://"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          required
        />
        <p className="mt-1 text-xs text-muted-foreground">
          {t("A URL da API é")} <span className="font-mono">{URL_PADRAO_DA_API_RECEITA}</span>.{" "}
          {t("A chave você gera em")}{" "}
          <a
            href={URL_DO_PAINEL_RECEITA}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            {t("Comprar créditos e gerar chave")}
          </a>
          .
        </p>
      </div>
      <div>
        <Label htmlFor="receita-chave">{t("Chave da API")}</Label>
        <Input
          id="receita-chave"
          className="mt-1"
          type="password"
          autoComplete="off"
          value={chave}
          minLength={8}
          placeholder={
            configurado && config?.api_key_last4
              ? `••••${config.api_key_last4}`
              : t("Cole a chave")
          }
          onChange={(e) => setChave(e.target.value)}
        />
        {configurado && (
          <p className="mt-1 text-xs text-muted-foreground">
            {t("Deixe em branco para manter a chave atual.")}
          </p>
        )}
      </div>
      {config?.last_check_error && (
        <p className="text-xs text-destructive">
          {t("Último teste falhou")}: {config.last_check_error}
        </p>
      )}
      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
      {aviso && (
        <p role="status" className="text-sm">
          {aviso}
        </p>
      )}
      <DialogFooter className="flex-wrap gap-2">
        {configurado && (
          <>
            {confirmandoRemocao ? (
              <>
                <span className="basis-full text-xs text-muted-foreground">
                  {t("Remover a integração? As buscas em andamento pausam até ela voltar.")}
                </span>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy}
                  onClick={() =>
                    void executar(async () => {
                      await apiClient.delete("/api/v1/prospecting/receita/config");
                      onFechar();
                      return null;
                    })
                  }
                >
                  {t("Confirmar remoção")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setConfirmandoRemocao(false)}
                >
                  {t("Cancelar")}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() => setConfirmandoRemocao(true)}
              >
                {t("Remover")}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void executar(async () => {
                  const r = await apiClient.post<{ data: { ok: boolean; erro?: string } }>(
                    "/api/v1/prospecting/receita/config/testar",
                    {},
                  );
                  if (!r.data.ok) throw new Error(r.data.erro ?? t("A conexão falhou."));
                  return t("Conexão funcionando.");
                })
              }
            >
              {t("Testar conexão")}
            </Button>
          </>
        )}
        <Button type="submit" disabled={busy || !baseUrl.trim() || (!configurado && !chave)}>
          {t("Salvar")}
        </Button>
      </DialogFooter>
    </form>
  );
}
