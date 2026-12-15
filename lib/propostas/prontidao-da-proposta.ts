// lib/propostas/prontidao-da-proposta.ts
import { lerContrato, lerTipoDocumento } from "./estrutura";
import { calcularProntidao, type Prontidao as ProntidaoBase } from "./prontidao";

export const MOTIVO_CONTRATO_INCOMPLETO = "Preencha nome e CNPJ/CPF do contratante e o nome do contratado.";

export interface Prontidao extends ProntidaoBase {
  /** `true` sempre que o tipo é proposta. */
  contratoCompleto: boolean;
  /** Frase para a tela quando o contrato bloqueia o envio; `null` caso contrário. */
  motivoContrato: string | null;
}

export interface PropostaParaProntidao {
  contact_id: string | null;
  titulo: string | null;
  pricing_status: "missing" | "catalog" | "manual" | "custom" | "approved";
  prazo_dias_uteis: number | null;
  pagamento: string | null;
  valid_until: string | null;
  /** Pode vir `null` (proposta anterior a este plano) ou `{}` (briefing vazio). */
  briefing_json: unknown;
  /** Ausente/qualquer coisa fora de 'contrato' = proposta (linha antiga). */
  tipo_documento?: unknown;
  contrato?: unknown;
}

/** No contrato, exige nome e documento do contratante e o nome do contratado. */
export function contratoEstaCompleto(tipoDocumento: unknown, contrato: unknown): boolean {
  if (lerTipoDocumento(tipoDocumento) !== "contrato") return true;
  const c = lerContrato(contrato);
  if (!c) return false;
  return (
    c.contratante.nome.trim().length > 0 &&
    c.contratante.documento.trim().length > 0 &&
    c.contratado.nome.trim().length > 0
  );
}

function temEscopo(briefingJson: unknown): boolean {
  if (briefingJson === null || typeof briefingJson !== "object" || Array.isArray(briefingJson)) return false;
  const escopo = (briefingJson as Record<string, unknown>).escopo;
  return typeof escopo === "string" && escopo.trim().length > 0;
}

/**
 * Monta `EntradaDeProntidao` a partir de uma linha de `crm_proposals` (mais
 * o booleano, já resolvido por quem chama, de "todo item tem preço"). É a
 * peça que faltava depois da Onda M0 (ver comentário em `prontidao.ts`).
 */
export function montarEntradaDeProntidao(proposta: PropostaParaProntidao, temItensComPreco: boolean): Prontidao {
  const base = calcularProntidao({
    temContato: proposta.contact_id !== null,
    temEscopo: temEscopo(proposta.briefing_json),
    temPrazo: proposta.prazo_dias_uteis !== null && proposta.prazo_dias_uteis > 0,
    temPrecoDefinido: proposta.pricing_status !== "missing",
    temPagamento: proposta.pagamento !== null && proposta.pagamento.trim().length > 0,
    temValidade: proposta.valid_until !== null,
    temConteudoCompleto: temItensComPreco,
  });
  const contratoCompleto = contratoEstaCompleto(proposta.tipo_documento, proposta.contrato);
  return {
    ...base,
    status: !contratoCompleto && base.status === "pronta_para_envio" ? "pronta_para_revisao" : base.status,
    contratoCompleto,
    motivoContrato: contratoCompleto ? null : MOTIVO_CONTRATO_INCOMPLETO,
  };
}
