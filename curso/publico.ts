import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Para quem o curso é montado. Uma rodada do gerador produz um dos dois:
 * - "cliente": só as telas da empresa (/app/*), sem o que é de quem opera a instalação;
 * - "equipe": tudo, inclusive o Admin da plataforma (o comportamento de sempre).
 */
export type Publico = "cliente" | "equipe";

// Módulos de /app que o cliente não vê: atualização é coisa de quem administra a VPS.
export const MODULOS_FORA_DO_CLIENTE: readonly string[] = ["atualizacao"];

export function publicoDoCurso(env: Record<string, string | undefined> = process.env): Publico {
  const v = env.CURSO_PUBLICO;
  if (v === undefined || v === "") return "equipe";
  if (v === "cliente" || v === "equipe") return v;
  throw new Error(`CURSO_PUBLICO precisa ser "cliente" ou "equipe" (veio "${v}")`);
}

export function moduloEntra(m: { id: string; tela: string }, p: Publico): boolean {
  if (p === "equipe") return true;
  return m.tela.startsWith("/app/") && !MODULOS_FORA_DO_CLIENTE.includes(m.id);
}

// As telas dos módulos excluídos saem do menu junto com eles: derivadas das lições, não copiadas.
let telasForaDoCliente: Set<string> | null = null;
function telasExcluidas(): Set<string> {
  if (telasForaDoCliente) return telasForaDoCliente;
  const pasta = path.join(path.dirname(fileURLToPath(import.meta.url)), "licoes");
  const telas = new Set<string>();
  for (const f of readdirSync(pasta).filter((n) => n.endsWith(".json"))) {
    const m = JSON.parse(readFileSync(path.join(pasta, f), "utf8")) as {
      id?: string;
      tela?: string;
    };
    if (m.id && m.tela && MODULOS_FORA_DO_CLIENTE.includes(m.id)) telas.add(m.tela);
  }
  return (telasForaDoCliente = telas);
}

export function telaEntraNoMenu(href: string, p: Publico): boolean {
  if (p === "equipe") return true;
  return !href.startsWith("/admin/") && !telasExcluidas().has(href);
}

/**
 * A foto deste módulo é só da equipe: tela do Admin, ou módulo de /app que o cliente não vê
 * (MODULOS_FORA_DO_CLIENTE). Regra ÚNICA para onde a foto mora (publicar-no-crm) e para o
 * caminho que a página da equipe aponta (montar): as duas não podem discordar.
 */
export function fotoSoDaEquipe(m: { id: string; tela: string }): boolean {
  return m.tela === "/admin" || m.tela.startsWith("/admin/") || MODULOS_FORA_DO_CLIENTE.includes(m.id);
}

/** Base do caminho da foto; jornada (sem módulo) fica na base pública. */
export function prefixoDaFoto(
  m: { id: string; tela: string } | undefined,
  base: string,
  baseEquipe: string,
): string {
  return m && fotoSoDaEquipe(m) ? baseEquipe : base;
}
