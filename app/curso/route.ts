/** Curso público do cliente com a marca do CRM — ver lib/curso/servir.ts. */
import { servirCurso } from "@/lib/curso/servir";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET() {
  return servirCurso("cliente");
}
