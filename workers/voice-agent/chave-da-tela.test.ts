/**
 * A chave da OpenAI cadastrada pela tela alcança a voz mesmo sem
 * `OPENAI_API_KEY` no ambiente: o boot não a exige e a ponte a usa.
 */
import { EventEmitter } from "node:events";

import { afterEach, describe, expect, it, vi } from "vitest";

const ws = vi.hoisted(() => ({ opcoes: null as null | { headers: Record<string, string> } }));

vi.mock("ws", async () => {
  const { EventEmitter: Emissor } = await import("node:events");
  class FakeWs extends Emissor {
    static OPEN = 1;
    readyState = 0;
    send = vi.fn();
    close = vi.fn();
    constructor(_url: string, opcoes: { headers: Record<string, string> }) {
      super();
      ws.opcoes = opcoes;
    }
  }
  return { default: FakeWs };
});
vi.mock("@/lib/instalacao/chaves-de-ia", () => ({
  chaveDaInstalacaoSync: vi.fn(() => "sk-da-tela"),
  chaveDaInstalacao: vi.fn(async () => "sk-da-tela"),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { AudioSocketCallBridge } from "./audioSocketBridge";
import { assertEnv } from "./index";

let ponte: AudioSocketCallBridge | null = null;
afterEach(() => {
  ponte?.close();
  ponte = null;
  vi.unstubAllEnvs();
});

describe("chave da tela na voz", () => {
  it("a ponte usa a chave da instalação quando a ligação não traz chave e não há env", () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const socket = Object.assign(new EventEmitter(), {
      setNoDelay: vi.fn(),
      write: vi.fn(),
      end: vi.fn(),
      destroyed: false,
    });
    ponte = new AudioSocketCallBridge(socket as never, {
      callId: "c",
      organizationId: "o",
      agentInstructions: "",
      voice: "marin",
      voiceSpeed: 1,
      onTranscriptTurn: () => {},
      onCallEnded: () => {},
      knowledgeSourceIdsPromise: Promise.resolve([]),
      searchKnowledge: async () => ({ trechos: [] }),
    });
    expect(ws.opcoes?.headers.Authorization).toBe("Bearer sk-da-tela");
  });

  it("o boot não exige OPENAI_API_KEY", () => {
    for (const k of ["ARI_URL", "ARI_WS_URL", "ARI_USERNAME", "ARI_PASSWORD"]) vi.stubEnv(k, "x");
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(() => assertEnv()).not.toThrow();
  });
});
