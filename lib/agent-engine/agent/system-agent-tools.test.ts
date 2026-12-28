import { describe, expect, it } from "vitest";

import { PERMISSOES_PADRAO } from "@/lib/agente-do-sistema/config";
import { ferramentasLocais, montarConjunto, type AcaoDoTurno, type PortasLocais } from "./system-agent-tools";

const P1 = "11111111-1111-4111-8111-111111111111";

function portas(chamadas: unknown[]): PortasLocais {
  return {
    nota: async () => {},
    tarefa: async () => ({ ok: true }),
    aviso: async () => {},
    produtos: async (itens) => {
      chamadas.push(itens);
      return { ok: true, adicionados: 1, ja_no_negocio: 0, ignorados: [], valor_atualizado: true };
    },
  };
}

function conjunto(fonte: "conversa" | "midia" | "ambos", leuMidia: boolean, produtos: boolean, chamadas: unknown[], acoes: AcaoDoTurno[]) {
  const permissions = { ...PERMISSOES_PADRAO, produtos, produtos_fonte: fonte };
  return montarConjunto({}, ferramentasLocais(portas(chamadas), { catalogo: [{ id: P1, nome: "Armário", tipo_de_preco: "fixo" }], fonte, leuMidia }), {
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
