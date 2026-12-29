/**
 * Cerca: chamada direta ao SDK de IA (`generateText`, `generateObject`,
 * `streamText`, `streamObject`, `embed`, `embedMany`) só existe em arquivo que
 * passa pelo gate dos tokens do plano e registra o uso em `llm_calls` —
 * `runModelCall` ou `lib/ai/chamada-medida.ts`. Fora disso, a chamada com a
 * chave da instalação não conta para a cota nem é recusada quando ela acaba.
 *
 * A allowlist abaixo só ENCOLHE, e cada entrada diz por quê.
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const ALLOWLIST: Record<string, string> = {
  "lib/agent-engine/edge/llm/run-model-call.ts": "é o seam: aplicarOrcamento + linha em llm_calls",
  "workers/media-derive-worker.ts":
    "visão de imagem: aplicarOrcamento (mesmo gate do seam) + registrarChamadaDeMidia com chave_da_instalacao",
  "lib/messaging/media/escada-de-transcricao.ts":
    "devolve o uso por transcribeMedindo; quem grava e aplica o teto é o media-derive-worker",
  "lib/ai/runtime/agent.ts": "@deprecated — runtime legado fora do caminho quente (spec 2026-07-23); remoção planejada",
  "workers/ai-response-worker.ts": "pipeline legado (recordLegacyNotice) — grava via logInvocation; remoção planejada",
};

const CHAMADA = /\b(generateText|generateObject|streamText|streamObject|embedMany|embed)\(/;
const MEDIDA = /\b(chamarModeloMedido|conferirTokensAntesDaChamada)\b/;

function arquivosQueChamamOSdk(): string[] {
  const saida = execSync(`git grep -lE "from ['\\"]ai['\\"]" -- lib app workers components hooks`, {
    encoding: "utf8",
  });
  return saida
    .split("\n")
    .filter(Boolean)
    .filter((f) => !/\.test\.|\/__tests__\//.test(f))
    .filter((f) => CHAMADA.test(readFileSync(f, "utf8")));
}

describe("toda chamada direta de modelo passa pelo gate de tokens", () => {
  const arquivos = arquivosQueChamamOSdk();

  it("acha os call sites (a sonda não está cega)", () => {
    expect(arquivos).toContain("lib/agent-engine/edge/llm/run-model-call.ts");
  });

  it("fora da allowlist, todo call site usa lib/ai/chamada-medida", () => {
    const fora = arquivos.filter((f) => !(f in ALLOWLIST) && !MEDIDA.test(readFileSync(f, "utf8")));
    expect(fora, "chame o modelo por chamarModeloMedido (lib/ai/chamada-medida.ts)").toEqual([]);
  });

  it("a allowlist não guarda entrada morta", () => {
    expect(Object.keys(ALLOWLIST).filter((f) => !arquivos.includes(f))).toEqual([]);
  });
});
