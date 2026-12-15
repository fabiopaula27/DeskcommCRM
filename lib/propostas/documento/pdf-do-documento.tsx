// lib/propostas/documento/pdf-do-documento.tsx
//
// A porta única do PDF do documento: despacha pelo registro de visuais. Um
// visual desconhecido (ou ausente — toda proposta antiga) cai no `padrao`,
// que é o layout de sempre.
import { renderToBuffer } from "@react-pdf/renderer";

import { VISUAIS_PDF } from "./visuais";
import type { DocumentoPdfInput } from "./visuais/blocos";

export { blocosDoDocumento } from "./visuais/blocos";
export type { BlocoDoPdf, DocumentoPdfInput, ItemDoPdf } from "./visuais/blocos";

export async function renderDocumentoPdf(input: DocumentoPdfInput): Promise<Buffer> {
  const visual = input.visual && Object.hasOwn(VISUAIS_PDF, input.visual) ? VISUAIS_PDF[input.visual] : VISUAIS_PDF.padrao;
  const buf = await renderToBuffer(visual(input));
  return buf as Buffer;
}
