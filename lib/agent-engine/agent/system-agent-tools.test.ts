import { describe, expect, it } from "vitest";

import { PERMISSOES_PADRAO } from "@/lib/agente-do-sistema/config";
import { ferramentasLocais, montarConjunto, type AcaoDoTurno, type PortasLocais } from "./system-agent-tools";

const P1 = "11111111-1111-4111-8111-111111111111";

function portas(chamadas: unknown[]): PortasLocais {
  return {
    nota: async () => {},
    tarefa: async () => ({ ok: true }),
    aviso: async () => {},
    produtos: async (itens, semCatalogo) => {
      chamadas.push(semCatalogo ? { itens, semCatalogo } : itens);
      return { ok: true, adicionados: 1, ja_no_negocio: 0, ignorados: [], valor_atualizado: true };
    },
  };
}

function conjunto(
  fonte: "conversa" | "midia" | "ambos",
  leuMidia: boolean,
  produtos: boolean,
  chamadas: unknown[],
  acoes: AcaoDoTurno[],
  padrao?: { id: string; nome: string },
) {
  const permissions = { ...PERMISSOES_PADRAO, produtos, produtos_fonte: fonte };
  return montarConjunto({}, ferramentasLocais(portas(chamadas), { catalogo: [{ id: P1, nome: "Armário", tipo_de_preco: "fixo" }], fonte, leuMidia, padrao }), {
    agente: { pipeline_ids: [], permissions },
    leadId: "l",
    contactId: "c",
    conversationId: "v",
    etapas: [],
    atividades: [],
    agora: new Date(),
    acoes,
    leuMidia,
  });
}

describe("preencher_produtos", () => {
  it("ausente com produtos:false (padrão), presente com true", () => {
    expect(conjunto("conversa", false, false, [], [])["preencher_produtos"]).toBeUndefined();
    const t = conjunto("conversa", false, true, [], [])["preencher_produtos"];
    expect(t).toBeDefined();
    expect(String(t!.description)).toContain(P1);
  });
  it("fonte midia sem mídia lida → recusa sem escrita", async () => {
    const chamadas: unknown[] = [];
    const acoes: AcaoDoTurno[] = [];
    const t = conjunto("midia", false, true, chamadas, acoes)["preencher_produtos"]!;
    const r = (await t.execute!({ itens: [{ product_id: P1 }] }, {} as never)) as { ok: boolean; motivo?: string };
    expect(r.ok).toBe(false);
    expect(r.motivo).toBe("fonte_sem_midia");
    expect(chamadas).toEqual([]);
    expect(acoes[0]?.status).toBe("recusada");
  });
  it("fonte midia com mídia lida → escreve", async () => {
    const chamadas: unknown[] = [];
    const acoes: AcaoDoTurno[] = [];
    const t = conjunto("midia", true, true, chamadas, acoes)["preencher_produtos"]!;
    await t.execute!({ itens: [{ product_id: P1 }] }, {} as never);
    expect(chamadas).toHaveLength(1);
    expect(acoes[0]?.status).toBe("feita");
  });
});

describe("preencher_produtos com produto padrão", () => {
  const padrao = { id: P1, nome: "Armário" };
  const schemaDe = (t: { inputSchema?: unknown }) => t.inputSchema as { safeParse(v: unknown): { success: boolean } };

  it("sem padrão: itens_sem_catalogo não existe no schema nem na descrição (como hoje)", () => {
    const t = conjunto("conversa", false, true, [], [])["preencher_produtos"]!;
    expect(String(t.description)).not.toContain("itens_sem_catalogo");
    const r = schemaDe(t as never).safeParse({ itens: [{ product_id: P1 }], itens_sem_catalogo: [{ nome: "x", preco_unit_cents: 1 }] });
    expect(r.success).toBe(true); // chave extra é descartada, nunca chega à porta
  });

  it("com padrão: a descrição ensina e o schema aceita; itens pode faltar se há sem-catálogo", async () => {
    const chamadas: unknown[] = [];
    const t = conjunto("conversa", false, true, chamadas, [], padrao)["preencher_produtos"]!;
    expect(String(t.description)).toContain("itens_sem_catalogo");
    expect(String(t.description)).toContain("Armário");
    const s = schemaDe(t as never);
    expect(s.safeParse({ itens_sem_catalogo: [{ nome: "espelho", preco_unit_cents: 15000 }] }).success).toBe(true);
    expect(s.safeParse({}).success).toBe(false);
    expect(s.safeParse({ itens_sem_catalogo: [{ nome: "", preco_unit_cents: 1 }] }).success).toBe(false);
    expect(s.safeParse({ itens_sem_catalogo: [{ nome: "a", preco_unit_cents: -1 }] }).success).toBe(false);
    await t.execute!({ itens: [], itens_sem_catalogo: [{ nome: "espelho", preco_unit_cents: 15000 }] }, {} as never);
    expect(chamadas).toEqual([{ itens: [], semCatalogo: [{ nome: "espelho", preco_unit_cents: 15000 }] }]);
  });
});
