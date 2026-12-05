/** Curso da equipe: só platform admin. O redirect do guard propaga (login / forbidden). */
import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { servirCurso } from "@/lib/curso/servir";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  await requirePlatformAdmin();
  const res = await servirCurso("equipe");
  res.headers.set("cache-control", "private, no-store");
  return res;
}
