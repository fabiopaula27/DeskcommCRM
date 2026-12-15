// lib/propostas/documento/visuais/index.ts — o registro dos visuais de PDF.
import type { DocumentProps } from "@react-pdf/renderer";
import type React from "react";

import type { VisualSlug } from "../../estrutura";
import type { DocumentoPdfInput } from "./blocos";
import { VisualClassico } from "./classico";
import { VisualContratoVerde } from "./contrato-verde";
import { VisualCorporativo } from "./corporativo";
import { VisualElegante } from "./elegante";
import { VisualModerno } from "./moderno";
import { VisualPadrao } from "./padrao";

export const VISUAIS_PDF: Record<VisualSlug, (i: DocumentoPdfInput) => React.ReactElement<DocumentProps>> = {
  padrao: VisualPadrao,
  classico: VisualClassico,
  moderno: VisualModerno,
  corporativo: VisualCorporativo,
  elegante: VisualElegante,
  contrato_verde: VisualContratoVerde,
};
