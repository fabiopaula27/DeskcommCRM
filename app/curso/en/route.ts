/** O curso deixou de ter idiomas: quem chegou por /curso/<idioma> vai para /curso. */
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return NextResponse.redirect(new URL("/curso", req.url), 307);
}
