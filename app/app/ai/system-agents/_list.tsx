"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";

export interface SystemAgentListItem {
  id: string;
  name: string;
  enabled: boolean;
  pipelines: string[];
  execucoes_7d: number;
  custo_usd_micros_7d: number;
  limite_atingido_hoje: boolean;
}

export function SystemAgentsList({ agents, canEdit }: { agents: SystemAgentListItem[]; canEdit: boolean }) {
  const t = useT();
  const router = useRouter();
  const [creating, setCreating] = React.useState(false);

  async function criar() {
    setCreating(true);
    try {
      const r = await apiClient.post<{ data: { id: string } }>("/api/v1/ai/system-agents", {
        name: t("Agente do sistema"),
        instructions: "",
        pipeline_ids: [],
      });
      router.push(`/app/ai/system-agents/${r.data.id}`);
    } catch (err) {
      showApiError(err);
      setCreating(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {canEdit ? (
        <div>
          <Button onClick={criar} disabled={creating}>
            {t("Novo agente do sistema")}
          </Button>
        </div>
      ) : null}
      {agents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("Nenhum agente do sistema ainda.")}</p>
      ) : (
        agents.map((a) => (
          <Link key={a.id} href={`/app/ai/system-agents/${a.id}`}>
            <Card className="transition-colors hover:bg-muted/40">
              <CardContent className="flex flex-col gap-2 pt-6">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{a.name}</span>
                  <Badge variant={a.enabled ? "default" : "secondary"}>{a.enabled ? t("Ligado") : t("Desligado")}</Badge>
                  {a.limite_atingido_hoje ? (
                    <Badge variant="outline">{t("Limite diário atingido — volta amanhã")}</Badge>
                  ) : null}
                </div>
                <div className="text-sm text-muted-foreground">
                  {t("Funis")}: {a.pipelines.length > 0 ? a.pipelines.join(", ") : "—"}
                </div>
                <div className="text-sm text-muted-foreground">
                  {t("Últimos 7 dias:")} {a.execucoes_7d} {t("execuções")} · US$ {(a.custo_usd_micros_7d / 1_000_000).toFixed(2)}
                </div>
              </CardContent>
            </Card>
          </Link>
        ))
      )}
    </div>
  );
}
