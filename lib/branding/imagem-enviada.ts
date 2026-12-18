/**
 * A imagem que chega por multipart (campo `arquivo`) para a logo da empresa e a
 * foto do perfil — decidida pelos BYTES, nunca pelo `file.type` que o cliente
 * escolhe. Reaproveita o farejador do logo da marca (`logo-arquivo.ts`) e o
 * mesmo teto (`TAMANHO_MAXIMO_DO_LOGO`); SVG e qualquer outro tipo são recusados.
 */

import { TAMANHO_MAXIMO_DO_LOGO, urlPublicaDoLogo, type ExtensaoDeLogo } from "./logo";
import { extensaoDe, farejarTipo, pareceSvg, podeApagar } from "./logo-arquivo";

export type ImagemEnviada =
  | { ok: true; bytes: Uint8Array; ext: ExtensaoDeLogo; contentType: string }
  | { ok: false; mensagem: string };

export async function lerImagemEnviada(form: FormData): Promise<ImagemEnviada> {
  const file = form.get("arquivo");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, mensagem: "Envie uma imagem PNG ou JPG no campo 'arquivo'." };
  }
  if (file.size > TAMANHO_MAXIMO_DO_LOGO) {
    return { ok: false, mensagem: "A imagem precisa ter até 512 KB." };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (pareceSvg(bytes)) {
    return { ok: false, mensagem: "SVG não é aceito. Exporte a imagem em PNG ou JPG." };
  }
  const tipo = farejarTipo(bytes);
  if (!tipo) return { ok: false, mensagem: "A imagem precisa ser PNG ou JPG." };
  return { ok: true, bytes, ext: extensaoDe(tipo), contentType: tipo };
}

/**
 * O caminho no bucket que uma URL gravada aponta — SÓ quando ela é a URL pública
 * deste Storage (`base`) para um objeto dentro de `prefixo` com nome no formato
 * de `caminhoNovoDoLogo`. Qualquer outra coisa (URL colada à mão, outro domínio,
 * outro prefixo) devolve `null` e nunca vira `remove` no storage.
 */
export function caminhoAnteriorDaUrl(
  url: string | null | undefined,
  prefixo: string,
  base: string,
): string | null {
  if (!url || !base) return null;
  const inicio = urlPublicaDoLogo("", base);
  if (!url.startsWith(inicio)) return null;
  const caminho = url.slice(inicio.length).split(/[?#]/)[0] ?? "";
  return podeApagar(caminho, prefixo) ? caminho : null;
}
