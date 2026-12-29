// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

let transcriber: { transcribe: (b: Buffer, m: string) => Promise<string> } | null = null;
let respostaDaIa: string | Error = "";
let modelo: unknown = { model: {} };

vi.mock("../notes/_comum", () => ({
  contextoDasAnotacoes: async () => ({
    ok: true,
    orgId: "orgA",
    contatoId: "c1",
    userId: "u1",
    ehGerente: false,
    supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { timezone: "America/Sao_Paulo" } }) }) }) }) },
  }),
}));
vi.mock("@/lib/messaging/media/transcritor-da-organizacao", () => ({
  depsReaisDoTranscritor: async () => ({}),
  transcritorDaOrganizacao: async () => ({ transcriber, motivo: "sem chave" }),
}));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolverModeloDoPonto: async () => modelo }));
vi.mock("ai", () => ({
  generateText: async () => {
    if (respostaDaIa instanceof Error) throw respostaDaIa;
    return { text: respostaDaIa };
  },
}));

import { POST } from "./route";

function pedido(tipo = "agendamento") {
  const form = new FormData();
  form.append("tipo", tipo);
  form.append("audio", new Blob([new Uint8Array(10)], { type: "audio/webm" }), "a.webm");
  return POST(new NextRequest("https://x/api/v1/contacts/c1/rascunho-por-audio", { method: "POST", body: form }), {
    params: Promise.resolve({ id: "c1" }),
  });
}

beforeEach(() => {
  transcriber = { transcribe: async () => "reunião online amanhã às 15h para fechar a proposta" };
  respostaDaIa = '{"titulo":"Fechar a proposta","data":"2026-12-02","hora":"15:00","modalidade":"online"}';
  modelo = { model: {} };
});

describe("POST rascunho-por-audio", () => {
  it("transcreve e devolve os campos que a IA preencheu", async () => {
    const r = await pedido();
    const j = (await r.json()) as { data: { transcricao: string; campos: Record<string, unknown>; iaPreencheu: boolean } };
    expect(r.status).toBe(200);
    expect(j.data.transcricao).toContain("reunião online");
    expect(j.data.campos).toMatchObject({ titulo: "Fechar a proposta", data: "2026-12-02", hora: "15:00", modalidade: "online" });
    expect(j.data.iaPreencheu).toBe(true);
  });

  it("sem IA de áudio na empresa: 409 pedindo para preencher à mão", async () => {
    transcriber = null;
    expect((await pedido()).status).toBe(409);
  });

  it("IA falhou: devolve a transcrição como título, sem inventar campos", async () => {
    respostaDaIa = new Error("timeout");
    const j = (await (await pedido("tarefa")).json()) as { data: { campos: Record<string, unknown>; iaPreencheu: boolean } };
    expect(j.data.iaPreencheu).toBe(false);
    expect(j.data.campos).toMatchObject({ titulo: "reunião online amanhã às 15h para fechar a proposta", data: null, hora: null });
  });

  it("tokens do plano esgotados: rascunho à mão, com o motivo para a tela explicar", async () => {
    const { TokensEsgotadosError } = await import("@/lib/cobranca/gate-de-tokens");
    respostaDaIa = new TokensEsgotadosError();
    const j = (await (await pedido("tarefa")).json()) as { data: { iaPreencheu: boolean; motivo?: string } };
    expect(j.data).toMatchObject({ iaPreencheu: false, motivo: "tokens_esgotados" });
  });

  it("tipo inválido é 400", async () => {
    expect((await pedido("outro")).status).toBe(400);
  });
});
