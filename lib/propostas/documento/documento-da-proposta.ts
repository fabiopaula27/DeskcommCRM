// lib/propostas/documento/documento-da-proposta.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { lerSecoesLivres } from "../estrutura";
import { resolverModelo, type ModeloResolvido } from "../modelos/resolver";
import { montarDadosDoDocumento, type ContatoParaDocumento, type DadosDaPropostaParaDocumento } from "./montar-dados";
import { renderizarDocumento, type SecaoRenderizada } from "./renderer";
import { substituirVariaveis } from "./variaveis";
import { ondePreencher, rotuloDaVariavel, type OndePreencher } from "./rotulos-das-variaveis";

export interface PropostaParaDocumento extends DadosDaPropostaParaDocumento {
  template_slug: string | null;
  secoes_editadas: unknown;
  /** Seções livres (jsonb nulo nas propostas antigas). Não nula = substitui o modelo. */
  secoes?: unknown;
}

export interface SecaoDoDocumento extends SecaoRenderizada {
  editada: boolean;
  /** Só em seção livre: o texto como foi escrito, com as `{{variáveis}}` — é o que o editor mostra e salva. */
  bruto?: string;
}

export interface CampoFaltando {
  caminho: string;
  rotulo: string;
  onde: OndePreencher;
  secoes: string[];
}

export interface DocumentoDaProposta {
  /** `null` quando o documento vem das seções livres da proposta. */
  modelo: ModeloResolvido | null;
  secoes: SecaoDoDocumento[];
  /** Uma entrada por OCORRÊNCIA (a mesma variável em duas seções conta duas). */
  pendencias: string[];
  /** Uma entrada por VARIÁVEL, na ordem em que aparece no documento. */
  camposFaltando: CampoFaltando[];
}

/** `secoes_editadas` é jsonb sem CHECK: só entra o que for texto. */
export function lerSecoesEditadas(valor: unknown): Record<string, string> {
  if (valor === null || typeof valor !== "object" || Array.isArray(valor)) return {};
  const saida: Record<string, string> = {};
  for (const [chave, texto] of Object.entries(valor as Record<string, unknown>)) {
    if (typeof texto === "string") saida[chave] = texto;
  }
  return saida;
}

function camposFaltandoDe(secoes: SecaoDoDocumento[]): CampoFaltando[] {
  const porCaminho = new Map<string, CampoFaltando>();
  for (const secao of secoes) {
    for (const caminho of secao.faltantes) {
      const existente = porCaminho.get(caminho);
      if (existente) {
        if (!existente.secoes.includes(secao.id)) existente.secoes.push(secao.id);
        continue;
      }
      porCaminho.set(caminho, {
        caminho,
        rotulo: rotuloDaVariavel(caminho),
        onde: ondePreencher(caminho),
        secoes: [secao.id],
      });
    }
  }
  return [...porCaminho.values()];
}

/**
 * O ÚNICO lugar que resolve modelo + dados + reescritas + pendências (D1 da
 * spec de 26/09). A rota do documento, a trava de envio, o snapshot e o PDF
 * chamam esta função — antes o cálculo estava copiado em três pontos.
 *
 * Não lança para "sem modelo": devolve `null`, e quem chama segue o caminho
 * da proposta sem documento.
 */
export async function montarDocumentoDaProposta(
  db: SupabaseClient,
  organizationId: string,
  proposta: PropostaParaDocumento,
  contato: ContatoParaDocumento | null,
): Promise<DocumentoDaProposta | null> {
  const livres = lerSecoesLivres(proposta.secoes);
  if (livres !== null) {
    // Seções livres: a lista É o documento. As mesmas variáveis {{…}} do
    // modelo, sem modelo; `secoes_editadas` não se aplica (o texto já é da proposta).
    const dados = montarDadosDoDocumento(proposta, contato);
    const secoes: SecaoDoDocumento[] = livres.map((s) => {
      const { textoRenderizado, faltantes } = substituirVariaveis(s.texto, dados);
      return { id: s.id, title: s.titulo, body: textoRenderizado, bruto: s.texto, faltantes, editada: false };
    });
    return {
      modelo: null,
      secoes,
      pendencias: secoes.flatMap((s) => s.faltantes),
      camposFaltando: camposFaltandoDe(secoes),
    };
  }

  if (!proposta.template_slug) return null;
  const modelo = await resolverModelo(db, organizationId, proposta.template_slug);
  if (!modelo) return null;

  const renderizado = renderizarDocumento(modelo, montarDadosDoDocumento(proposta, contato));
  const editadas = lerSecoesEditadas(proposta.secoes_editadas);
  const secoes: SecaoDoDocumento[] = renderizado.secoes.map((s) =>
    editadas[s.id] !== undefined
      ? { ...s, body: editadas[s.id]!, faltantes: [], editada: true }
      : { ...s, editada: false },
  );

  return {
    modelo,
    secoes,
    pendencias: secoes.flatMap((s) => s.faltantes),
    camposFaltando: camposFaltandoDe(secoes),
  };
}
