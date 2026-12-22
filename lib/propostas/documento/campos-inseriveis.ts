// Os campos que o botão "Inserir campo" oferece no texto de uma seção livre.
// Cada um é um caminho que `montarDadosDoDocumento` preenche (spec de 16/12).
import { rotuloDaVariavel } from "./rotulos-das-variaveis";

const PARTE = ["nome", "documento", "endereco", "cidade_uf", "cep", "telefone", "email"] as const;
/** Representante é só do contratante: o contratado é quem emite o documento. */
const CONTRATANTE = [...PARTE, "representante_nome", "representante_cpf"] as const;

export const GRUPOS_DE_CAMPOS: ReadonlyArray<{ grupo: string; campos: ReadonlyArray<{ caminho: string; rotulo: string }> }> = [
  { grupo: "Contratante", caminhos: CONTRATANTE.map((k) => `contratante.${k}`) },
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

const GRUPOS_DO_CONTRATO = new Set(["Contratante", "Contratado", "Contrato"]);

/** Proposta comum não tem o formulário do contrato: oferecer esses campos criaria pendência sem saída. */
export function gruposDeCampos(ehContrato: boolean): typeof GRUPOS_DE_CAMPOS {
  return ehContrato ? GRUPOS_DE_CAMPOS : GRUPOS_DE_CAMPOS.filter((g) => !GRUPOS_DO_CONTRATO.has(g.grupo));
}

/**
 * As seções que o documento mostra, no formato de seção livre. Usa o texto BRUTO
 * quando existe: gravar o renderizado apagaria as `{{variáveis}}` de vez.
 */
export function secoesDoDocumentoComoLivres(
  secoes: ReadonlyArray<{ id: string; title: string; body: string; bruto?: string }>,
): Array<{ id: string; titulo: string; texto: string }> {
  const vistos = new Set<string>();
  return secoes
    .filter((s) => (vistos.has(s.id) ? false : (vistos.add(s.id), true)))
    .map((s) => ({ id: s.id, titulo: s.title.slice(0, 120), texto: (s.bruto ?? s.body).slice(0, 20000) }));
}
