import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("./useAtendimentoV2", () => ({
  useAtendimentoV2: () => ({ data: { data: null, meta: { indisponivel: true } }, isLoading: false, isError: false }),
}));

import { RelatorioDeAtendimentoClient } from "./RelatorioDeAtendimentoClient";

describe("hidratação", () => {
  it("o HTML do servidor hidrata sem erro (o nó do chat só nasce depois)", async () => {
    const agora = new Date("2026-12-23T15:00:00Z");
    const arvore = () => (
      <QueryClientProvider client={new QueryClient()}>
        <RelatorioDeAtendimentoClient tz="America/Sao_Paulo" atendentes={[]} filas={[]} agora={agora}
          chat={() => <p>chat-de-teste</p>} sugestoes={() => null} />
      </QueryClientProvider>
    );
    const html = renderToString(arvore());
    const raiz = document.createElement("div");
    raiz.innerHTML = html;
    document.body.appendChild(raiz);

    const erros: unknown[] = [];
    const espiao = vi.spyOn(console, "error").mockImplementation((...a) => void erros.push(a));
    await act(async () => {
      hydrateRoot(raiz, arvore(), { onRecoverableError: (e) => void erros.push(e) });
    });
    espiao.mockRestore();
    expect(erros).toEqual([]);
  });
});
