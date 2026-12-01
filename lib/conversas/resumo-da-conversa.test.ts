import { describe, expect, it } from "vitest";

import { montarTranscricao } from "./resumo-da-conversa";

describe("transcrição do resumo da conversa", () => {
  it("marca quem falou, usa a transcrição de áudio e pula mensagem sem texto", () => {
    const t = montarTranscricao(
      [
        { direction: "inbound", body: "Quero um box", media_derived_text: null, created_at: "2026-12-01T13:00:00Z" },
        { direction: "outbound", body: "", media_derived_text: "Mando o orçamento hoje", created_at: "2026-12-01T13:05:00Z" },
        { direction: "inbound", body: null, media_derived_text: null, created_at: "2026-12-01T13:06:00Z" },
      ],
      "America/Sao_Paulo",
    );
    const linhas = t.split("\n");
    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toMatch(/Cliente: Quero um box$/);
    expect(linhas[1]).toMatch(/Empresa: Mando o orçamento hoje$/);
  });

  it("sem nada legível devolve vazio (a rota responde sem chamar a IA)", () => {
    expect(montarTranscricao([], "America/Sao_Paulo")).toBe("");
  });
});
