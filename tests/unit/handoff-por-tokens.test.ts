/**
 * PLANOS EM TOKENS — a escolta do turno diante de `TokensEsgotadosError`
 * (spec 2026-12-28-planos-em-tokens, decisão 6):
 *
 *  - turno de resposta → a passagem a humano que já existe, SEM mensagem nova
 *    ao cliente final (o aviso de código que o teto de gasto manda não sai);
 *  - turno de follow-up → pula (relança, a fila cancela com o motivo), sem
 *    passar a conversa a ninguém: o cliente não pediu nada.
 */
import { describe, expect, it, vi } from "vitest";

import {
  comHandoffSeOrcamentoAcabar,
  RESUMO_DO_HANDOFF_POR_TOKENS,
  RESUMO_DO_HANDOFF_SEM_IA_PADRAO,
  TITULO_DO_HANDOFF_POR_TOKENS,
  TITULO_DO_HANDOFF_SEM_IA_PADRAO,
} from "@/lib/agent-engine/agent/inbound-turn";
import type { DesfechoDoAviso } from "@/lib/agent-engine/agent/aviso-de-escalacao";
import { IaPadraoNaoConfiguradaError } from "@/lib/ai/ia-padrao";
import { TokensEsgotadosError } from "@/lib/cobranca/gate-de-tokens";
import { montarBriefingDaPassagem } from "@/lib/escalacao/briefing-da-passagem";

const ORG = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const CONVERSA = "33333333-3333-4333-8333-333333333333";

function poolFalso() {
  const chamadas: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    chamadas.push({ sql, params });
    return { rows: [], rowCount: 0 };
  });
  return { pool: { query } as never, chamadas };
}

const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) as never;

function contexto(pool: unknown, extra: { turnoDeFollowup?: boolean } = {}) {
  const avisarLead = vi.fn(async (): Promise<DesfechoDoAviso> => ({ avisado: true }));
  return {
    avisarLead,
    ctx: {
      pool: pool as never,
      tenantId: ORG,
      leadId: LEAD,
      conversationId: CONVERSA,
      briefingDoCheckpoint: async () => montarBriefingDaPassagem({ checkpoint: null }),
      avisarLead,
      log: log(),
      ...extra,
    },
  };
}

describe("escolta do turno com tokens esgotados", () => {
  it("turno de resposta: passa a conversa a humano SEM avisar o cliente final", async () => {
    const { pool, chamadas } = poolFalso();
    const { ctx, avisarLead } = contexto(pool);
    const erro = new TokensEsgotadosError();

    await expect(
      comHandoffSeOrcamentoAcabar(ctx, async () => {
        throw erro;
      }),
    ).rejects.toBe(erro);

    expect(avisarLead, "tokens esgotados não pode gerar mensagem nova ao cliente").not.toHaveBeenCalled();
    expect(chamadas.find((c) => c.sql.includes("set force_human = true"))).toBeDefined();
    const inbox = chamadas.find((c) => c.sql.includes("agent_inbox_items"));
    expect(inbox?.params).toContain(TITULO_DO_HANDOFF_POR_TOKENS);
    const passagem = chamadas.find((c) => c.sql.includes("insert into passagens_de_atendimento"));
    expect(passagem).toBeDefined();
    expect(JSON.stringify(chamadas.map((c) => c.params))).toContain(RESUMO_DO_HANDOFF_POR_TOKENS.slice(0, 40));
  });

  it("turno de follow-up: pula — relança sem passagem e sem aviso", async () => {
    const { pool, chamadas } = poolFalso();
    const { ctx, avisarLead } = contexto(pool, { turnoDeFollowup: true });
    const erro = new TokensEsgotadosError();

    await expect(
      comHandoffSeOrcamentoAcabar(ctx, async () => {
        throw erro;
      }),
    ).rejects.toBe(erro);

    expect(avisarLead).not.toHaveBeenCalled();
    expect(chamadas, "follow-up sem tokens não muda a conversa de mãos").toEqual([]);
  });
});

describe("escolta do turno sem IA padrão configurada (spec 2026-12-29)", () => {
  it("turno de resposta: passa a conversa a humano, sem avisar o cliente, com o título próprio", async () => {
    const { pool, chamadas } = poolFalso();
    const { ctx, avisarLead } = contexto(pool);
    const erro = new IaPadraoNaoConfiguradaError();

    await expect(
      comHandoffSeOrcamentoAcabar(ctx, async () => {
        throw erro;
      }),
    ).rejects.toBe(erro);

    expect(avisarLead).not.toHaveBeenCalled();
    expect(chamadas.find((c) => c.sql.includes("set force_human = true"))).toBeDefined();
    expect(chamadas.find((c) => c.sql.includes("agent_inbox_items"))?.params).toContain(TITULO_DO_HANDOFF_SEM_IA_PADRAO);
    expect(JSON.stringify(chamadas.map((c) => c.params))).toContain(RESUMO_DO_HANDOFF_SEM_IA_PADRAO.slice(0, 40));
  });

  it("turno de follow-up: pula sem mudar a conversa de mãos", async () => {
    const { pool, chamadas } = poolFalso();
    const { ctx } = contexto(pool, { turnoDeFollowup: true });
    const erro = new IaPadraoNaoConfiguradaError();
    await expect(comHandoffSeOrcamentoAcabar(ctx, async () => { throw erro; })).rejects.toBe(erro);
    expect(chamadas).toEqual([]);
  });
});
