"use client";

/**
 * Conteúdo provisório dos slots `chat` e `sugestoes`. A Task 6 troca estes
 * dois componentes pelos reais (mesma assinatura: recebem o contexto).
 */
import { useT } from "@/hooks/i18n/useT";

import { Bloco } from "@/app/app/relatorios/_components/blocos/Blocos";

import type { ContextoDoRelatorio } from "./RelatorioDeAtendimentoClient";

export function ChatPadrao(_ctx: ContextoDoRelatorio) {
  const t = useT();
  return (
    <div className="flex h-full items-center justify-center p-6 text-center text-sm text-text-muted">
      {t("Em breve: pergunte à IA sobre este relatório.")}
    </div>
  );
}

export function SugestoesPadrao(_ctx: ContextoDoRelatorio) {
  const t = useT();
  return (
    <Bloco titulo={t("Sugestões")}>
      <p className="text-sm text-text-muted">{t("Em breve: sugestões da IA para melhorar o atendimento.")}</p>
    </Bloco>
  );
}
