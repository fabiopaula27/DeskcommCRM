import { describe, expect, it, vi } from "vitest";

import { createMcpAgentDraft, mcpAgentDraftRecords } from "./create-draft";

const ORG = "11111111-1111-4111-8111-111111111111";
const corpo = (usa: boolean) => ({
  name: "Atendente",
  version: {
    system_prompt: "Você é um atendente de testes.",
    provider: "openai",
    model: "gpt-retrato",
    credential_id: "22222222-2222-4222-8222-222222222222",
    channel_session_id: null,
    usa_ia_padrao: usa,
  },
});
const PADRAO = { provider: "anthropic", model: "claude-do-plano" };

describe("criação de agente MCP no Padrão da organização", () => {
  it("o retrato da linha é o par em vigor, sem credencial da org", () => {
    const r = mcpAgentDraftRecords({ orgId: ORG, userId: "u" }, corpo(true), {}, PADRAO);
    expect(r.version).toMatchObject({ usa_ia_padrao: true, provider: "anthropic", model: "claude-do-plano", credential_id: null });
    expect(r.agent.model).toBe("anthropic/claude-do-plano");
  });

  it("flag sem IA padrão configurada: recusa", () => {
    expect(() => mcpAgentDraftRecords({ orgId: ORG, userId: "u" }, corpo(true), {}, null)).toThrow("ia_padrao_nao_configurada");
  });

  it("fora do padrão nada muda", () => {
    const r = mcpAgentDraftRecords({ orgId: ORG, userId: "u" }, corpo(false), {}, PADRAO);
    expect(r.version).toMatchObject({ provider: "openai", model: "gpt-retrato" });
  });

  it("caminho transacional lê o par pelo pool e grava o retrato dele", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("platform_config")) {
        return { rows: [{ chave: "IA_PADRAO_PROVEDOR", valor: "anthropic" }, { chave: "IA_PADRAO_MODELO", valor: "claude-do-plano" }] };
      }
      if (sql.includes("crm_pipelines") || sql.includes("ai_knowledge_sources")) return { rows: [] };
      return { rows: [{ id: "x" }] };
    });
    await createMcpAgentDraft({ query } as never, { orgId: ORG, userId: "u" }, corpo(true));
    const ins = query.mock.calls.find(([sql]) => String(sql).includes("insert into ai_agent_versions"))!;
    const params = ins[1] as unknown[];
    expect(params).toContain("anthropic");
    expect(params).toContain("claude-do-plano");
    expect(params).not.toContain("gpt-retrato");
  });
});
