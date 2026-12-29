"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { ProspectingClient } from "../prospecting/_client";
import { NovaBuscaReceita } from "./_form";
import { SeloDeCreditos } from "./_creditos";
import { ConfigReceitaDialog, URL_DO_PAINEL_RECEITA, type ConfigReceita } from "./_config-dialog";

/**
 * Prospecção CNPJ Receita: a criação (formulário de 4 abas) é desta página; a
 * abordagem e o acompanhamento são os da Prospecção (`ProspectingClient` com
 * `origem="receita"`), que lista só as buscas da Receita.
 */
export function ProspeccaoReceitaClient() {
  const t = useT();
  const queryClient = useQueryClient();
  const [dialogo, setDialogo] = useState(false);
  const config = useQuery({
    queryKey: ["prospecting-receita-config"],
    queryFn: async () =>
      (await apiClient.get<{ data: ConfigReceita }>("/api/v1/prospecting/receita/config")).data,
  });
  const configurado = !!config.data?.configurado;

  const cabecalho = (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">CRM</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">
          {t("Prospecção CNPJ Receita")}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          {t(
            "Encontre empresas pelos dados da Receita Federal, aborde aos poucos e acompanhe quem avança na conversa.",
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <SeloDeCreditos
          creditos={config.data?.creditos_restantes}
          lidosEm={config.data?.creditos_lidos_em}
        />
        <Button variant="outline" asChild>
          <a href={URL_DO_PAINEL_RECEITA} target="_blank" rel="noopener noreferrer">
            {t("Comprar créditos e gerar chave")}
          </a>
        </Button>
        <Button variant="outline" onClick={() => setDialogo(true)}>
          {t("Configurar integração")}
        </Button>
      </div>
    </header>
  );

  return (
    <>
      <ProspectingClient
        origem="receita"
        cabecalho={cabecalho}
        criacao={
          config.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("Carregando integração…")}
            </p>
          ) : (
            <NovaBuscaReceita
              configurado={configurado}
              onConfigurar={() => setDialogo(true)}
              onCriada={() => void queryClient.invalidateQueries({ queryKey: ["prospecting"] })}
            />
          )
        }
      />
      <ConfigReceitaDialog
        aberto={dialogo}
        onAbertoChange={setDialogo}
        config={config.data ?? null}
        onMudou={() => config.refetch()}
      />
    </>
  );
}
