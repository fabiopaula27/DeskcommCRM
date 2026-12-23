"use client";

import type { ReactNode } from "react";

import { ListaDeAvaliacoes } from "@/components/avaliacao-atendimento/ListaDeAvaliacoes";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";

/** Só o agente de atendimento ganha a aba; o formulário segue inteiro dentro da primeira. */
export function AbasDoAgente({ agentId, children }: { agentId: string; children: ReactNode }) {
  const t = useT();
  return (
    <Tabs defaultValue="config" className="flex flex-col gap-6">
      <TabsList className="self-start">
        <TabsTrigger value="config">{t("Configuração")}</TabsTrigger>
        <TabsTrigger value="avaliacoes">{t("Avaliações")}</TabsTrigger>
      </TabsList>
      <TabsContent value="config" className="mt-0 flex flex-col gap-6">
        {children}
      </TabsContent>
      <TabsContent value="avaliacoes" className="mt-0">
        <ListaDeAvaliacoes systemAgentId={agentId} />
      </TabsContent>
    </Tabs>
  );
}
