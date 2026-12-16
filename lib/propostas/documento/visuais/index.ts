// lib/propostas/documento/visuais/index.ts — o registro dos visuais de PDF.
import type { DocumentProps } from "@react-pdf/renderer";
import type React from "react";

import type { VisualSlug } from "../../estrutura";
import type { DocumentoPdfInput } from "./blocos";
import { VisualPadrao } from "./padrao";

// TEMPORÁRIO (Task 2): executivo e minimalista usam o layout padrao até seus
// próprios layouts existirem.
export const VISUAIS_PDF: Record<VisualSlug, (i: DocumentoPdfInput) => React.ReactElement<DocumentProps>> = {
  padrao: VisualPadrao,
  executivo: VisualPadrao,
  minimalista: VisualPadrao,
};
