/** Fotos das telas do Admin para o curso da equipe: só platform admin, lidas de curso-equipe/capturas. */
import { readFile } from "node:fs/promises";
import path from "node:path";

import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { caminhoDaFotoInterna } from "@/lib/curso/foto-interna";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TIPOS: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export async function GET(_req: Request, ctx: { params: Promise<{ arquivo: string }> }) {
  await requirePlatformAdmin();
  const { arquivo } = await ctx.params;
  const raiz = path.join(process.cwd(), "curso-equipe", "capturas");
  const caminho = caminhoDaFotoInterna(arquivo, raiz);
  if (!caminho) return new Response("not found", { status: 404 });
  try {
    const bytes = await readFile(caminho);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "content-type": TIPOS[path.extname(caminho)] ?? "application/octet-stream",
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new Response("not found", { status: 404 });
  }
}
