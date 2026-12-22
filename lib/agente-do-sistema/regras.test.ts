import { describe, expect, it } from "vitest";

import { PERMISSOES_PADRAO, systemAgentInputSchema, type Permissoes } from "./config";
import {
  FERRAMENTAS_PROIBIDAS,
  dentroDoLimite,
  ferramentasPermitidas,
  inicioDoDia,
  mudancaHumanaRecente,
  podeMoverPara,
} from "./regras";
import { contaNoLimite } from "./regras";

const tudo = Object.fromEntries(Object.keys(PERMISSOES_PADRAO).map((k) => [k, true])) as Permissoes;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("ferramentasPermitidas", () => {
  it("padrão dá exatamente 8 ferramentas", () => {
    expect(ferramentasPermitidas(PERMISSOES_PADRAO).sort()).toEqual(
      [
        "crm_get_lead",
        "crm_list_stages",
        "crm_list_tags",
        "crm_move_lead_stage",
        "crm_manage_tags",
        "crm_update_lead",
        "crm_propose_lead_fields_from_document",
        "registrar_nota",
      ].sort(),
    );
  });
  it("tudo ligado nunca inclui ferramenta proibida", () => {
    const f = ferramentasPermitidas(tudo);
    expect(f).toContain("crm_assign_conversation");
    expect(f).toContain("criar_tarefa");
    expect(f).toContain("abrir_aviso_central");
    for (const n of f) {
      expect(FERRAMENTAS_PROIBIDAS).not.toContain(n);
      expect(n).not.toMatch(/send|enviar|delete|archive|apagar/);
    }
    expect(FERRAMENTAS_PROIBIDAS).toContain("crm_send_whatsapp_message");
  });
});

describe("dentroDoLimite", () => {
  it("limite", () => {
    expect(dentroDoLimite(499, 500)).toBe(true);
    expect(dentroDoLimite(500, 500)).toBe(false);
  });
});

describe("inicioDoDia", () => {
  it("usa o fuso da organização", () => {
    expect(inicioDoDia(new Date("2026-12-17T02:30:00Z"), "America/Sao_Paulo").toISOString()).toBe(
      "2026-12-16T03:00:00.000Z",
    );
  });
});

describe("mudancaHumanaRecente", () => {
  const agora = new Date("2026-12-17T12:00:00Z");
  const min = (n: number) => new Date(agora.getTime() - n * 60_000).toISOString();
  it("usuário 5 min atrás", () => {
    expect(mudancaHumanaRecente([{ tipo: "etapa", ator: "usuario", em: min(5) }], "etapa", agora)).toBe(true);
  });
  it("usuário 11 min atrás", () => {
    expect(mudancaHumanaRecente([{ tipo: "etapa", ator: "usuario", em: min(11) }], "etapa", agora)).toBe(false);
  });
  it("ator nulo conta como humano", () => {
    expect(mudancaHumanaRecente([{ tipo: "etapa", ator: null, em: min(2) }], "etapa", agora)).toBe(true);
  });
  it("agente não conta", () => {
    expect(mudancaHumanaRecente([{ tipo: "etapa", ator: "agente", em: min(1) }], "etapa", agora)).toBe(false);
  });
  it("outro campo não conta", () => {
    expect(mudancaHumanaRecente([{ tipo: "etiqueta", ator: "usuario", em: min(1) }], "etapa", agora)).toBe(false);
  });
});

describe("podeMoverPara", () => {
  it("outro funil", () => {
    expect(
      podeMoverPara({ pipeline_id: B, kind: "open" }, { pipeline_ids: [A], permissions: PERMISSOES_PADRAO }),
    ).toEqual({ ok: false, motivo: "outro_funil" });
  });
  it("ganho sem permissão", () => {
    expect(
      podeMoverPara({ pipeline_id: A, kind: "won" }, { pipeline_ids: [A], permissions: PERMISSOES_PADRAO }),
    ).toEqual({ ok: false, motivo: "ganho_perda_sem_permissao" });
  });
  it("ganho com permissão", () => {
    expect(
      podeMoverPara({ pipeline_id: A, kind: "won" }, { pipeline_ids: [A], permissions: tudo }),
    ).toEqual({ ok: true });
  });
});

describe("systemAgentInputSchema", () => {
  const base = { name: "x", instructions: "y", pipeline_ids: [A] };
  it("rejeita limite fora da faixa", () => {
    expect(systemAgentInputSchema.safeParse({ ...base, daily_run_limit: 0 }).success).toBe(false);
    expect(systemAgentInputSchema.safeParse({ ...base, daily_run_limit: 100001 }).success).toBe(false);
  });
  it("mantém permissões omitidas no padrão", () => {
    const r = systemAgentInputSchema.parse({ ...base, permissions: { tarefa: true } });
    expect(r.permissions).toEqual({ ...PERMISSOES_PADRAO, tarefa: true });
    expect(r.daily_run_limit).toBe(500);
    expect(r.read_media).toBe(true);
  });
});

describe("contaNoLimite — avaliação inválida foi cobrada", () => {
  it("erro com avaliacao_invalida conta; outros erros e pulos não", () => {
    expect(contaNoLimite("erro", "avaliacao_invalida")).toBe(true);
    expect(contaNoLimite("avaliacao", null)).toBe(true);
    expect(contaNoLimite("agiu", null)).toBe(true);
    for (const r of ["avaliacao_sem_lead", "avaliacao_vazia", "avaliacao_falhou", "Error: x", null]) {
      expect(contaNoLimite("erro", r)).toBe(false);
    }
    expect(contaNoLimite("pulado:limite_diario", "avaliacao_invalida")).toBe(false);
  });
});

