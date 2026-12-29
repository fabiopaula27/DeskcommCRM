/**
 * "PADRÃO DA ORGANIZAÇÃO" NO FORMULÁRIO DO AGENTE (spec 2026-12-29).
 *
 * Com a IA padrão da instalação configurada, o agente novo nasce nela; sem ela,
 * nasce como sempre. A versão já gravada manda: quem está no padrão abre no
 * padrão (com o par em vigor), quem não está continua no que escolheu.
 */
import { describe, expect, it } from "vitest";

import { buildState } from "@/app/app/ai/agents/[id]/_components/AgentForm";
import type { AgentVersionRow } from "@/hooks/ai/useAgentVersions";
import { rotuloDaIaPadrao } from "@/lib/ai/ia-padrao-tela";

const t = (texto: string) => texto;
const PADRAO = { provider: "anthropic", model: "claude-do-plano" };

describe("agente novo e a IA padrão", () => {
  it("⭐ com IA padrão configurada, nasce no padrão com o par dela e a chave da instalação", () => {
    const e = buildState({ version: null, t, provedorPadrao: "openai", iaPadrao: PADRAO });
    expect(e.usa_ia_padrao).toBe(true);
    expect(e.provider).toBe("anthropic");
    expect(e.model).toBe("claude-do-plano");
  });

  it("sem IA padrão, nasce como antes", () => {
    const e = buildState({ version: null, t, provedorPadrao: "openai", iaPadrao: null });
    expect(e.usa_ia_padrao).toBe(false);
    expect(e.provider).toBe("openai");
  });

  it("versão no padrão reabre no padrão, mostrando o par EM VIGOR (não o retrato)", () => {
    const v = { provider: "openai", model: "gpt-antigo", credential_id: null, usa_ia_padrao: true } as unknown as AgentVersionRow;
    const e = buildState({ version: v, t, iaPadrao: PADRAO });
    expect(e).toMatchObject({ usa_ia_padrao: true, provider: "anthropic", model: "claude-do-plano" });
  });

  it("versão no padrão sem IA padrão configurada continua marcada (a tela avisa)", () => {
    const v = { provider: "openai", model: "gpt-antigo", credential_id: null, usa_ia_padrao: true } as unknown as AgentVersionRow;
    expect(buildState({ version: v, t, iaPadrao: null }).usa_ia_padrao).toBe(true);
  });

  it("versão fora do padrão não muda ao abrir", () => {
    const v = { provider: "openai", model: "gpt-5", credential_id: "c1" } as unknown as AgentVersionRow;
    expect(buildState({ version: v, t, iaPadrao: PADRAO })).toMatchObject({ usa_ia_padrao: false, provider: "openai", model: "gpt-5" });
  });

  it("a linha da tela diz provedor · modelo", () => {
    expect(rotuloDaIaPadrao(PADRAO)).toBe("Anthropic (Claude) · claude-do-plano");
  });
});
