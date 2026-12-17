/**
 * Cerca: o agente do sistema NUNCA envia mensagem. A garantia é por AUSÊNCIA —
 * o turno não nomeia ferramenta de envio e o conjunto passa pelo filtro único
 * `ferramentasPermitidas` (lib/agente-do-sistema/regras.ts).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { FERRAMENTAS_PROIBIDAS } from "@/lib/agente-do-sistema/regras";

const raiz = process.cwd();
const ARQUIVOS = [
  "lib/agent-engine/agent/system-agent-turn.ts",
  "lib/agent-engine/agent/system-agent-tools.ts",
];

function semComentarios(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("agente do sistema nunca envia", () => {
  for (const arq of ARQUIVOS) {
    it(`${arq} não nomeia ferramenta proibida`, () => {
      const src = semComentarios(readFileSync(join(raiz, arq), "utf8"));
      for (const nome of FERRAMENTAS_PROIBIDAS) expect(src).not.toContain(nome);
      expect(src).not.toMatch(/sendMessage|enviarMensagem|channel\.send/);
    });
  }

  it("o conjunto de ferramentas passa por ferramentasPermitidas", () => {
    const tools = readFileSync(join(raiz, ARQUIVOS[1]!), "utf8");
    const turno = readFileSync(join(raiz, ARQUIVOS[0]!), "utf8");
    expect(tools).toMatch(/ferramentasPermitidas\(/);
    expect(turno).toMatch(/montarConjunto\(/);
  });

  it("o handler está registrado no worker", () => {
    const main = readFileSync(join(raiz, "workers/agent-worker/main.ts"), "utf8");
    expect(main).toMatch(/handlers\.set\("system_agent_turn", createSystemAgentTurnHandler\(turnDeps\)\)/);
  });
});

describe("agente do sistema — ponto de IA", () => {
  it("system_agent_turn está registrado como 'Agente do sistema'", async () => {
    const { PONTOS_DE_IA } = await import("@/lib/ai/pontos/registro");
    const p = PONTOS_DE_IA.find((x) => x.id === "system_agent_turn");
    expect(p?.rotulo).toBe("Agente do sistema");
    expect(p?.exige.tools).toBe(true);
  });
});
