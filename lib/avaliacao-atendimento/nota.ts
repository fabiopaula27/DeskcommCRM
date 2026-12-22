/** Nota e classificação da avaliação de atendimento (puro, sem I/O). */

export type Classificacao = "excelente" | "muito_bom" | "bom" | "precisa_melhorar" | "critico";

export const ROTULO_DA_CLASSIFICACAO: Record<Classificacao, string> = {
  excelente: "Excelente",
  muito_bom: "Muito bom",
  bom: "Bom",
  precisa_melhorar: "Precisa melhorar",
  critico: "Crítico",
};

export function classificar(nota: number): Classificacao {
  if (nota >= 90) return "excelente";
  if (nota >= 80) return "muito_bom";
  if (nota >= 70) return "bom";
  if (nota >= 60) return "precisa_melhorar";
  return "critico";
}

export function arredondar2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Σ(nota/10 × peso), 2 casas. Critério ausente conta 0; peso 0 é ignorado. */
export function notaDoPerfil(notas: Record<string, number>, pesos: Record<string, number>): number {
  let soma = 0;
  for (const [chave, peso] of Object.entries(pesos)) {
    if (!(peso > 0)) continue;
    soma += ((notas[chave] ?? 0) / 10) * peso;
  }
  return arredondar2(soma);
}
