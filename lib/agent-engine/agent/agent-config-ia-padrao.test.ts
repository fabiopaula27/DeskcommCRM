import { describe, expect, it, vi } from "vitest";

import { llmOverrideDoAgente, loadPublishedAgentConfigById } from "./agent-config";

const BASE = {
  operation_mode: "automatic",
  paused_at: null,
  operation_revision: "1",
  agent_id: "a1",
  version_id: "v1",
  agent_name: "Atendente",
  system_prompt: "x",
  provider: "openai",
  model: "gpt-retrato",
  credential_id: "cred-1",
  max_steps: 5,
  history_message_window: 20,
  history_token_window: 8000,
  handoff_keywords: [],
  handoff_tool_enabled: true,
  handoff_legal_enabled: true,
  proposal_ai_draft_enabled: false,
  split_messages: false,
  split_max_chars: 500,
  inbound_debounce_ms: null,
  reply_min_interval_ms: null,
  multimodal_input: false,
  cases_enabled: false,
  followup: null,
  tool_ids: [],
  active_kb_version_id: null,
  config: {},
  operator_enabled: false,
  operator_model: null,
  operator_tool_ids: [],
  pipeline_ids: [],
  knowledge_source_ids: [],
  trigger_config: null,
  version_created_by: null,
  agent_created_by: null,
  voz_enabled: false,
  voz_quando: "espelhar",
};

const carregar = async (extra: Record<string, unknown>) => {
  const db = { query: vi.fn().mockResolvedValue({ rows: [{ ...BASE, ...extra }] }) };
  const cfg = await loadPublishedAgentConfigById(db as never, "org", "a1");
  return { cfg: cfg!, sql: db.query.mock.calls[0]![0] as string };
};

describe("agente no Padrão da organização (9139)", () => {
  it("lê a flag e o par da instalação na MESMA consulta", async () => {
    const { sql } = await carregar({});
    expect(sql).toMatch(/v\.usa_ia_padrao/);
    expect(sql).toMatch(/IA_PADRAO_PROVEDOR/);
    expect(sql).toMatch(/IA_PADRAO_MODELO/);
  });

  it("com IA padrão configurada: provider/modelo são os da instalação e sem credencial da org", async () => {
    const { cfg } = await carregar({ usa_ia_padrao: true, ia_padrao_provider: "anthropic", ia_padrao_model: "claude-do-plano" });
    expect(cfg).toMatchObject({ usaIaPadrao: true, provider: "anthropic", model: "claude-do-plano", credentialId: null });
    expect(llmOverrideDoAgente(cfg)).toEqual({ provider: "anthropic", credentialId: null, iaPadrao: true });
  });

  it("sem IA padrão: mantém o retrato, sem credencial, e a flag segue para o seam recusar", async () => {
    const { cfg } = await carregar({ usa_ia_padrao: true, ia_padrao_provider: null, ia_padrao_model: null });
    expect(cfg).toMatchObject({ usaIaPadrao: true, provider: "openai", model: "gpt-retrato", credentialId: null });
    expect(llmOverrideDoAgente(cfg).iaPadrao).toBe(true);
  });

  it("agente fora do padrão: nada muda", async () => {
    const { cfg } = await carregar({ usa_ia_padrao: false, ia_padrao_provider: "anthropic", ia_padrao_model: "claude-do-plano" });
    expect(cfg).toMatchObject({ usaIaPadrao: false, provider: "openai", model: "gpt-retrato", credentialId: "cred-1" });
    expect(llmOverrideDoAgente(cfg)).toEqual({ provider: "openai", credentialId: "cred-1" });
  });
});

describe("imagem nova antes da 9139 (coluna ausente)", () => {
  it("42703 em usa_ia_padrao: repete sem a coluna e o agente fica fora do padrão", async () => {
    const db = {
      query: vi
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('column v.usa_ia_padrao does not exist'), { code: "42703" }))
        .mockResolvedValueOnce({ rows: [{ ...BASE }] }),
    };
    const cfg = await loadPublishedAgentConfigById(db as never, "org", "a1");
    expect(cfg).toMatchObject({ usaIaPadrao: false, provider: "openai", credentialId: "cred-1" });
    expect(db.query.mock.calls[1]![0]).not.toMatch(/v\.usa_ia_padrao/);
  });

  it("outro erro continua subindo", async () => {
    const db = { query: vi.fn().mockRejectedValue(Object.assign(new Error("x"), { code: "57014" })) };
    await expect(loadPublishedAgentConfigById(db as never, "org", "a1")).rejects.toThrow("x");
  });
});

