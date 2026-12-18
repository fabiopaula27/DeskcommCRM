"use client";

/**
 * Carrega o Facebook JS SDK UMA vez e inicializa com o App da instalação.
 * A versão da Graph vem do GET do canal (o cliente não lê env do servidor).
 */

export interface FBLoginResposta {
  authResponse?: { code?: string } | null;
  status?: string;
}

export interface FBSdk {
  init(opts: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void;
  login(cb: (r: FBLoginResposta) => void, opts: Record<string, unknown>): void;
}

declare global {
  interface Window {
    FB?: FBSdk;
    fbAsyncInit?: () => void;
  }
}

const SRC = "https://connect.facebook.net/pt_BR/sdk.js";
export const CARGA_DO_SDK_MS = 15_000;
let carregando: Promise<FBSdk> | null = null;
let iniciadoCom: string | null = null;

function iniciar(fb: FBSdk, appId: string, graphVersion: string): FBSdk {
  const chave = `${appId}|${graphVersion}`;
  if (iniciadoCom !== chave) {
    fb.init({ appId, autoLogAppEvents: true, xfbml: false, version: graphVersion });
    iniciadoCom = chave;
  }
  return fb;
}

export function carregarFacebookSdk(appId: string, graphVersion: string): Promise<FBSdk> {
  if (typeof window === "undefined") return Promise.reject(new Error("sem janela"));
  if (window.FB) return Promise.resolve(iniciar(window.FB, appId, graphVersion));
  if (!carregando) {
    carregando = new Promise<FBSdk>((resolve, reject) => {
      const falhar = () => {
        carregando = null;
        reject(new Error("Não foi possível carregar o SDK da Meta."));
      };
      const limite = setTimeout(falhar, CARGA_DO_SDK_MS);
      window.fbAsyncInit = () => {
        clearTimeout(limite);
        if (window.FB) resolve(window.FB);
        else falhar();
      };
      const s = document.createElement("script");
      s.src = SRC;
      s.async = true;
      s.defer = true;
      s.crossOrigin = "anonymous";
      s.onerror = () => {
        clearTimeout(limite);
        falhar();
      };
      document.body.appendChild(s);
    });
  }
  return carregando.then((fb) => iniciar(fb, appId, graphVersion));
}
