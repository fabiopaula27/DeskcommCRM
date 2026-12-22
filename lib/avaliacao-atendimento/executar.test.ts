import { describe, expect, it, vi } from "vitest";

import { executarAvaliacao, type AgenteDeAvaliacao, type JobDeAvaliacao, type MensagemParaAvaliar, type PortasDaAvaliacao } from "./executar";

const job: JobDeAvaliacao = {
  id: "job-1",
  organization_id: "org-1",
  payload: { system_agent_id: "ag-1", conversation_id: "conv-1", modo: "avaliacao" },
};

const agente: AgenteDeAvaliacao = {
  id: "ag-1",
  enabled: true,
  kind: "atendimento",
  instructions: "",
  pipeline_ids: ["p1"],
  daily_run_limit: 100,
  evaluation_settings: {},
};

const msgs: MensagemParaAvaliar[] = [
  { id: "m1", autor: "cliente", user_id: null, criado_em: "2026-12-22T10:00:00Z", texto: "Oi", autor_nome: "Cliente" },
  { id: "m2", autor: "equipe", user_id: "u1", criado_em: "2026-12-22T10:05:00Z", texto: "Olá!", autor_nome: "Ana" },
];

function portas(over: Partial<PortasDaAvaliacao> = {}): PortasDaAvaliacao {
  return {
    agente: vi.fn(async () => agente),
    fuso: vi.fn(async () => "America/Sao_Paulo"),
    execucoesDesde: vi.fn(async () => 0),
    mensagens: vi.fn(async () => msgs),
    leadDaConversa: vi.fn(async () => ({ lead_id: "l1", contact_id: "c1" })),
    jaAvaliada: vi.fn(async () => false),
    modelo: vi.fn(async () => ({
      objeto: {
        tipo_atendimento: "dúvida",
        perfis: [{ perfil: "atendimento", notas: { comunicacao: 4, resolucao: 4 } }],
        falhas: [],
      },
      inputTokens: 10,
      outputTokens: 5,
      costCents: 0.5,
      modelo: "m",
    })),
    gravar: vi.fn(async () => "ev-1"),
    aviso: vi.fn(async () => undefined),
    registrar: vi.fn(async () => undefined),
    ...over,
  };
}

describe("executarAvaliacao", () => {
  it("caminho feliz: grava 1 avaliação com nota do servidor e registra avaliou", async () => {
    const p = portas();
    expect(await executarAvaliacao(p, job)).toBe("avaliou");
    expect(p.gravar).toHaveBeenCalledTimes(1);
    const g = vi.mocked(p.gravar).mock.calls[0]![0];
    expect(g.user_id).toBe("u1");
    expect(g.ultima_mensagem_em).toBe("2026-12-22T10:05:00Z");
    expect(g.calculada.nota_geral).toBeGreaterThan(0);
    expect(g.calculada.nota_geral).toBeLessThan(100);
    const run = vi.mocked(p.registrar).mock.calls[0]![0];
    expect(run.outcome).toBe("avaliou");
    expect(run.input_tokens).toBe(10);
    expect(run.cost_usd_micros).toBe(5000);
  });

  it("só IA/cliente respondeu → nada_a_fazer sem chamar o modelo", async () => {
    const p = portas({ mensagens: vi.fn(async () => [msgs[0]!, { ...msgs[1]!, autor: "ia" as const }]) });
    expect(await executarAvaliacao(p, job)).toBe("nada_a_fazer");
    expect(p.modelo).not.toHaveBeenCalled();
  });

  it("já avaliada → nada_a_fazer", async () => {
    const p = portas({ jaAvaliada: vi.fn(async () => true) });
    expect(await executarAvaliacao(p, job)).toBe("nada_a_fazer");
    expect(p.modelo).not.toHaveBeenCalled();
    expect(p.gravar).not.toHaveBeenCalled();
  });

  it("sem lead nos funis → nada_a_fazer", async () => {
    const p = portas({ leadDaConversa: vi.fn(async () => null) });
    expect(await executarAvaliacao(p, job)).toBe("nada_a_fazer");
    expect(p.modelo).not.toHaveBeenCalled();
  });

  it("nota baixa abre aviso 1×; alerta_central:false não abre", async () => {
    const p = portas();
    await executarAvaliacao(p, job);
    expect(p.aviso).toHaveBeenCalledTimes(1);
    expect(vi.mocked(p.aviso).mock.calls[0]![2]).toMatch(/^Atendimento com nota /);
    const q = portas({ agente: vi.fn(async () => ({ ...agente, evaluation_settings: { alerta_central: false } })) });
    await executarAvaliacao(q, job);
    expect(q.aviso).not.toHaveBeenCalled();
  });

  it("agente padrão ou desligado → pulado:desligado", async () => {
    const a = portas({ agente: vi.fn(async () => ({ ...agente, kind: "padrao" })) });
    expect(await executarAvaliacao(a, job)).toBe("pulado:desligado");
    const b = portas({ agente: vi.fn(async () => null) });
    expect(await executarAvaliacao(b, job)).toBe("pulado:desligado");
    expect(a.modelo).not.toHaveBeenCalled();
  });

  it("limite diário → pulado:limite_diario", async () => {
    const p = portas({ execucoesDesde: vi.fn(async () => 100) });
    expect(await executarAvaliacao(p, job)).toBe("pulado:limite_diario");
  });

  it("modelo lança → erro registrado, nada gravado", async () => {
    const p = portas({ modelo: vi.fn(async () => { throw new Error("boom"); }) });
    expect(await executarAvaliacao(p, job)).toBe("erro");
    expect(p.gravar).not.toHaveBeenCalled();
    expect(vi.mocked(p.registrar).mock.calls[0]![0].outcome).toBe("erro");
  });

  it("lixo da IA nunca derruba: grava nota 0 crítica", async () => {
    const p = portas({ modelo: vi.fn(async () => ({ objeto: "lixo", inputTokens: null, outputTokens: null, costCents: null })) });
    expect(await executarAvaliacao(p, job)).toBe("avaliou");
    expect(vi.mocked(p.gravar).mock.calls[0]![0].calculada.nota_geral).toBe(0);
  });
});
