import { describe, expect, it } from "vitest";

import { lerAbasDoAtendimento, nomeDoArquivoDoAtendimento } from "./abas-do-pdf";
import { filtrosGravaveis } from "./filtros-gravaveis";
import { gerarPdfDoAtendimento, type DadosDoPdfAtendimento } from "./pdf";
import { ordenarAtendentes, rotuloDoAtendente, ultimasSugestoes } from "./pdf";

const OPCOES = { empresa: "Clínica Ação", logo: null, geradoEm: new Date("2026-12-28T15:00:00Z"), tz: "America/Sao_Paulo" };

const base = (o: Partial<DadosDoPdfAtendimento> = {}): DadosDoPdfAtendimento => ({
  abas: ["visao_geral", "atendentes", "canais", "sugestoes"],
  periodo: { de: "2026-12-22", ate: "2026-12-28" },
  filtrosTexto: "Todos os canais",
  visaoGeral: null,
  anterior: null,
  atendentes: [],
  canais: [],
  estrelas: null,
  sugestoes: null,
  ...o,
});

const visao = {
  conversas_unicas: 10,
  recebidas: 12,
  concluidas: 8,
  pendentes_agora: 2,
  taxa_conclusao: 0.66,
  transferencias: 1,
  taxa_transferencia: 0.1,
  primeira_resposta_media_s: 340,
  primeira_resposta_mediana_s: 120,
  por_dia: [
    { dia: "2026-12-22", recebidas: 3, concluidas: 1 },
    { dia: "2026-12-23", recebidas: 9, concluidas: 7 },
  ],
  por_canal: [
    { canal: "whatsapp", recebidas: 9 },
    { canal: "instagram", recebidas: 3 },
  ],
  por_hora: [],
};

describe("lerAbasDoAtendimento", () => {
  it("null e todas valem as quatro", () => {
    for (const v of [null, "todas"]) {
      const r = lerAbasDoAtendimento(v);
      expect(r).toEqual({ ok: true, abas: ["visao_geral", "atendentes", "canais", "sugestoes"] });
    }
  });
  it("uma aba", () => expect(lerAbasDoAtendimento("canais")).toEqual({ ok: true, abas: ["canais"] }));
  it("mantém a ordem canônica", () =>
    expect(lerAbasDoAtendimento("sugestoes,visao_geral")).toEqual({ ok: true, abas: ["visao_geral", "sugestoes"] }));
  it("vazio, desconhecida e todas combinada são erro", () => {
    for (const v of ["", "x", "todas,canais"]) expect(lerAbasDoAtendimento(v).ok).toBe(false);
  });
});

describe("nomeDoArquivoDoAtendimento", () => {
  it("usa as duas datas", () =>
    expect(nomeDoArquivoDoAtendimento("2026-12-22", "2026-12-28")).toBe("Relatorio-de-atendimento-2026-12-22-a-2026-12-28.pdf"));
});

describe("filtrosGravaveis", () => {
  it("só as chaves definidas", () =>
    expect(filtrosGravaveis({ from: "a", to: "b", canal: "whatsapp" })).toEqual({ canal: "whatsapp" }));
});

describe("gerarPdfDoAtendimento", () => {
  it("dados vazios geram um PDF", async () => {
    const pdf = await gerarPdfDoAtendimento(base(), OPCOES);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("só sugestões, sem nenhuma guardada", async () => {
    const pdf = await gerarPdfDoAtendimento(base({ abas: ["sugestoes"], sugestoes: null }), OPCOES);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("com números, celular e textos longos", async () => {
    const longo = "Reduzir o tempo de resposta fora do horário comercial com acentuação ".repeat(8);
    const pdf = await gerarPdfDoAtendimento(
      base({
        visaoGeral: { ...visao, avaliacao: { nota_media: 85, estrelas: 4.5, avaliadas: 6 } },
        anterior: { ...visao, recebidas: 6, avaliacao: { nota_media: 70, estrelas: 3.5, avaliadas: 4 } },
        estrelas: { nota_media: 85, estrelas: 4.5, avaliadas: 6 },
        atendentes: [
          { user_id: null, origem: "celular", nome: null, recebidos: 1, assumidos: 0, participacoes: 1, concluidos: 0, pendentes: 0, transferencias_feitas: 0, transferencias_recebidas: 0, mensagens_humanas: 4, primeira_resposta_media_s: null, primeira_resposta_mediana_s: null, nota_media_avaliacao: null },
          { user_id: "u1", origem: "equipe", nome: "João Conceição da Silva Ferreira de Albuquerque", estrelas: 4, recebidos: 5, assumidos: 5, participacoes: 5, concluidos: 4, pendentes: 1, transferencias_feitas: 0, transferencias_recebidas: 1, mensagens_humanas: 30, primeira_resposta_media_s: 90, primeira_resposta_mediana_s: 80, nota_media_avaliacao: 82 },
        ],
        canais: [{ canal: "whatsapp_oficial", conversas_unicas: 4, recebidas: 5, concluidas: 3, pendentes_agora: 1, primeira_resposta_media_s: 50, primeira_resposta_mediana_s: 40 }],
        sugestoes: [{ titulo: "Responder mais rápido", problema: longo, prova: longo, acao: longo, prioridade: "alta" }],
      }),
      OPCOES,
    );
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(1500);
  });
});

describe("degradação das sugestões e linha do celular", () => {
  it("erro ao ler sugestões (não é tabela ausente) → null, sem derrubar o PDF", async () => {
    const q: Record<string, unknown> = {};
    for (const k of ["select", "eq", "order"]) q[k] = () => q;
    q.limit = async () => ({ data: null, error: { code: "57014", message: "timeout" } });
    const ctx = { admin: { from: () => q }, orgId: "o1", tz: "America/Sao_Paulo", requestId: "r",
      filtros: { from: "2026-12-22T03:00:00.000Z", to: "2026-12-29T03:00:00.000Z" } } as never;
    await expect(ultimasSugestoes(ctx)).resolves.toBeNull();
  });

  it("linha sem user_id é o celular: rótulo e por último", () => {
    const linhas = [
      { user_id: null, nome: null } as never,
      { user_id: "u1", nome: "Ana", concluidos: 1 } as never,
    ];
    const ord = ordenarAtendentes(linhas);
    expect(rotuloDoAtendente(ord[1]!)).toBe("Celular (sem atendente)");
    expect(rotuloDoAtendente(ord[0]!)).toBe("Ana");
  });
});
