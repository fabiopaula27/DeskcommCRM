/** Resolve o arquivo de uma foto interna do curso da equipe, ou null se o nome não for o canônico. */
import path from "node:path";

const NOME_DA_FOTO = /^[a-z0-9-]+(--[a-z0-9-]+){2}\.(jpg|png|webp)$/;

export function caminhoDaFotoInterna(arquivo: string, raiz: string): string | null {
  if (!NOME_DA_FOTO.test(arquivo)) return null;
  return path.join(raiz, arquivo);
}
