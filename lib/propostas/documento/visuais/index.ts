// lib/propostas/documento/visuais/index.ts — o registro dos visuais de PDF.
import type { DocumentProps } from "@react-pdf/renderer";
import type React from "react";

import type { VisualSlug } from "../../estrutura";
import type { DocumentoPdfInput } from "./blocos";
import { VisualExecutivo } from "./executivo";
import { VisualMinimalista } from "./minimalista";
import { VisualNoturna } from "./noturna";
import { VisualPadrao } from "./padrao";

export const VISUAIS_PDF: Record<VisualSlug, (i: DocumentoPdfInput) => React.ReactElement<DocumentProps>> = {
  padrao: VisualPadrao,
  executivo: VisualExecutivo,
  minimalista: VisualMinimalista,
  noturna: VisualNoturna,
};
