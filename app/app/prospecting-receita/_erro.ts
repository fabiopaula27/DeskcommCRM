import { ApiError } from "@/lib/api/types";

/**
 * Mensagem do servidor quando a API respondeu (já vem em português); falha de rede
 * ou erro inesperado (`TypeError: Failed to fetch`) vira a frase de reserva.
 */
export function mensagemDoErro(e: unknown, reserva: string): string {
  if (e instanceof ApiError && e.message && !/^HTTP \d+$/.test(e.message)) return e.message;
  return reserva;
}
