// Os campos que o botão "Inserir campo" oferece no texto de uma seção livre.
// Cada um é um caminho que `montarDadosDoDocumento` preenche (spec de 16/12).
import { rotuloDaVariavel } from "./rotulos-das-variaveis";

const PARTE = ["nome", "documento", "endereco", "cidade_uf", "cep", "telefone", "email"] as const;

export const GRUPOS_DE_CAMPOS: ReadonlyArray<{ grupo: string; campos: ReadonlyArray<{ caminho: string; rotulo: string }> }> = [
  { grupo: "Contratante", caminhos: PARTE.map((k) => `contratante.${k}`) },
  { grupo: "Contratado", caminhos: PARTE.map((k) => `contratado.${k}`) },
  { grupo: "Contrato", caminhos: ["contrato.inicio", "contrato.termino"] },
  {
    grupo: "Proposta",
    caminhos: ["client.name", "investment.total_formatted", "schedule.estimated_days", "commercial_terms.validity_days"],
  },
].map(({ grupo, caminhos }) => ({ grupo, campos: caminhos.map((caminho) => ({ caminho, rotulo: rotuloDaVariavel(caminho) })) }));

/** Insere `{{caminho}}` entre `inicio` e `fim`; devolve o texto novo e onde o cursor fica. */
export function inserirVariavel(texto: string, inicio: number, fim: number, caminho: string): { texto: string; cursor: number } {
  const marca = `{{${caminho}}}`;
  const a = Math.max(0, Math.min(inicio, texto.length));
  const b = Math.max(a, Math.min(fim, texto.length));
  return { texto: texto.slice(0, a) + marca + texto.slice(b), cursor: a + marca.length };
}
