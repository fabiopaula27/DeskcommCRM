/**
 * A marca que aparece nas fotos do curso. Vem de variáveis do operador da bancada
 * (nada de nome, cor ou logo escrito no código): a bancada local mostra o que estas
 * variáveis disserem, e a captura recusa começar sem elas — foto sem a marca
 * certa é foto que se refaz.
 *
 *   CURSO_MARCA_NOME     nome da instalação (platform_branding.app_name)
 *   CURSO_MARCA_COR      #rrggbb, a cor de ação
 *   CURSO_MARCA_LOGO     URL https de um PNG/JPG público, OU o caminho ABSOLUTO de um arquivo local existente,
 *                        OU a palavra `nenhum` (sem logo: a instalação fica sem arquivo de logo)
 *   CURSO_TEMA_VIOLETA   ligado | desligado — o tema da extensão solutcrm/tema-violeta. Ligado,
 *                        vale nos DOIS níveis: a organização (/app) e a plataforma (/admin e login).
 *                        Desligado deixa os dois no estado de fábrica.
 *
 * Este arquivo é puro (sem banco, sem rede): quem grava é `aplicarMarcaNaBancada`,
 * em curso/semear-demonstracao.ts.
 */

import { statSync } from "node:fs";
import path from "node:path";

export type MarcaDaBancada = {
  nome: string;
  cor: string;
  /** URL https, caminho absoluto de arquivo, ou null quando a bancada pediu explicitamente "nenhum". */
  logoUrl: string | null;
  temaVioleta: boolean;
};

type Env = Record<string, string | undefined>;

function obrigatoria(env: Env, nome: string): string {
  const v = (env[nome] ?? "").trim();
  if (!v) throw new Error(`${nome} faltando: a bancada precisa dizer a marca das fotos (veja curso/marca-da-bancada.ts)`);
  return v;
}

/** O logo é um arquivo local quando é um caminho ABSOLUTO que existe (URL com esquema nunca é). */
export function logoEhArquivo(valor: string): boolean {
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(valor) || !path.isAbsolute(valor)) return false;
  try {
    return statSync(valor).isFile();
  } catch {
    return false;
  }
}

export function marcaDaBancada(env: Env = process.env): MarcaDaBancada {
  const nome = obrigatoria(env, "CURSO_MARCA_NOME");
  const cor = obrigatoria(env, "CURSO_MARCA_COR");
  if (!/^#[0-9a-fA-F]{6}$/.test(cor)) throw new Error(`CURSO_MARCA_COR inválida: esperado #rrggbb`);
  const logoBruto = obrigatoria(env, "CURSO_MARCA_LOGO");
  const semLogo = logoBruto === "nenhum";
  const logoUrl = semLogo ? null : logoBruto;
  if (logoUrl !== null && !logoEhArquivo(logoUrl)) {
    let url: URL | null = null;
    try {
      url = new URL(logoUrl);
    } catch {
      url = null;
    }
    if (!url || url.protocol !== "https:")
      throw new Error("CURSO_MARCA_LOGO inválida: esperado uma URL https ou o caminho absoluto de um arquivo existente");
  }
  const tema = obrigatoria(env, "CURSO_TEMA_VIOLETA");
  if (tema !== "ligado" && tema !== "desligado") throw new Error(`CURSO_TEMA_VIOLETA inválida: esperado ligado ou desligado`);
  return { nome, cor, logoUrl, temaVioleta: tema === "ligado" };
}

/**
 * A linha singleton de `platform_branding` como se uma pessoa a tivesse escrito pela tela
 * (seeded_from_env=false: o .env nunca a sobrescreve). A cor vai em minúsculas porque o CHECK
 * do banco é `^#[0-9a-f]{6}$`; o logo vai como CAMINHO em brand-logos, nunca como URL.
 */
export function linhaDaMarca(m: MarcaDaBancada, logoPath: string | null) {
  return {
    id: 1,
    app_name: m.nome,
    accent_hex: m.cor.toLowerCase(),
    logo_path: logoPath,
    logo_url: null,
    logo_dark_path: null,
    seeded_from_env: false,
    fallback_at: null,
    fallback_reason: null,
  };
}

/** A chave de lib/extensions/tema-da-plataforma.ts (CHAVE_TEMA_DA_PLATAFORMA); aquele módulo puxa o cliente admin, então não é importado aqui. */
export const CHAVE_TEMA_DA_PLATAFORMA = "APP_TEMA_DA_PLATAFORMA";

/**
 * A linha de `platform_config` que a tela Marca grava ao escolher o tema da plataforma
 * (updatePlatformTheme -> gravarPelaTela com ehSegredo=false): valor em claro, sem envelope.
 */
export function linhaDoTemaDaPlataforma(instalacaoId: string, ator: string, agora = new Date()) {
  return {
    chave: CHAVE_TEMA_DA_PLATAFORMA,
    valor: instalacaoId,
    eh_segredo: false,
    semeado_do_env: false,
    ciphertext: null,
    iv: null,
    tag: null,
    last4: null,
    updated_by: ator,
    updated_at: agora.toISOString(),
  };
}
