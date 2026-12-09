/**
 * O TEXTO do aviso de mensagem atendente — puro, sem banco e sem rede, para a
 * tela (lista de marcadores, limite do campo) e o envio usarem a mesma régua.
 */

export type AcaoDoAvisoAoAtendente = "marcado" | "remarcado" | "cancelado";

/** Os marcadores aceitos no texto — a tela os lista. */
export const MARCADORES_DO_AVISO_AO_ATENDENTE = [
  "{atendente}",
  "{cliente}",
  "{participantes}",
  "{servico}",
  "{data}",
  "{hora}",
  "{acao}",
] as const;

export const TEMPLATE_PADRAO_DO_AVISO_AO_ATENDENTE =
  "Olá {atendente}, reunião {acao}: {servico} com {participantes} em {data} às {hora}.";

/** O tamanho máximo do texto personalizado — o mesmo do Zod da rota. */
export const TAMANHO_MAXIMO_DO_TEMPLATE = 1000;

export interface ValoresDoAvisoAoAtendente {
  atendente: string;
  cliente: string;
  participantes: string;
  servico: string;
  data: string;
  hora: string;
  acao: AcaoDoAvisoAoAtendente;
}

/** Troca TODAS as ocorrências de cada marcador. Texto vazio usa o padrão. */
export function renderizarAvisoAoAtendente(template: string | null, v: ValoresDoAvisoAoAtendente): string {
  const base = template && template.trim().length > 0 ? template : TEMPLATE_PADRAO_DO_AVISO_AO_ATENDENTE;
  const mapa: Record<string, string> = {
    "{atendente}": v.atendente,
    "{cliente}": v.cliente,
    "{participantes}": v.participantes,
    "{servico}": v.servico,
    "{data}": v.data,
    "{hora}": v.hora,
    "{acao}": v.acao,
  };
  return base.replace(/\{(atendente|cliente|participantes|servico|data|hora|acao)\}/g, (m) => mapa[m] ?? m);
}
