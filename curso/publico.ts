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

// A tela de cada módulo excluído também sai do menu (o menu lista telas, não só módulos).
const TELAS_FORA_DO_CLIENTE: readonly string[] = ["/app/settings/atualizacao"];

export function telaEntraNoMenu(href: string, p: Publico): boolean {
  if (p === "equipe") return true;
  return !href.startsWith("/admin/") && !TELAS_FORA_DO_CLIENTE.includes(href);
}

export function prefixoDaFoto(tela: string, base: string, baseAdmin: string): string {
  return tela.startsWith("/admin/") ? baseAdmin : base;
}
