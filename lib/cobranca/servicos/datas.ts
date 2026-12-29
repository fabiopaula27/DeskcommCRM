/**
 * Datas civis (`AAAA-MM-DD`) do menu Serviços, no fuso da cobrança
 * (America/Sao_Paulo). Vencimento é DIA, não instante: comparar texto
 * `AAAA-MM-DD` ordena certo.
 */
import { FUSO_PADRAO } from "@/lib/cobranca/fuso";

export function hojeEmSaoPaulo(agora: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO_PADRAO, year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

function partes(data: string): [number, number, number] {
  const [a, m, d] = data.split("-").map(Number);
  return [a!, m!, d!];
}

function emTexto(a: number, m: number, d: number): string {
  return `${String(a).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** +n dias (negativo recua). */
export function somarDias(data: string, n: number): string {
  const [a, m, d] = partes(data);
  const t = new Date(Date.UTC(a, m - 1, d + n));
  return emTexto(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** +n meses, prendendo no último dia do mês de destino: 31/01 + 1 → 28/02 (ou 29). */
export function somarMeses(data: string, n: number): string {
  const [a, m, d] = partes(data);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  return emTexto(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, Math.min(d, ultimo));
}
