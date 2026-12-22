import { MAX_CAMPOS_DO_NEGOCIO, type CustomFieldDef } from "@/lib/schemas/settings";
import { escopoDoCampo } from "@/lib/leads/campos-do-funil";

export type PertenceA = "negocio" | "contato" | "ambos";

export type LinhaDeCampo = {
  pipelineId: string;
  key: string;
  label: string;
  type: CustomFieldDef["type"];
  pertenceA: PertenceA;
  negocio: CustomFieldDef | null;
  contato: CustomFieldDef | null;
};

export type CampoDoFormulario = Omit<CustomFieldDef, "escopo"> & { pertenceA: PertenceA };

/** Junta negócio+contato de mesma key em uma linha, na ordem da primeira aparição. */
export function linhasDoFunil(pipelineId: string, campos: CustomFieldDef[]): LinhaDeCampo[] {
  const porKey = new Map<string, LinhaDeCampo>();
  for (const campo of campos) {
    let linha = porKey.get(campo.key);
    if (!linha) {
      linha = {
        pipelineId,
        key: campo.key,
        label: campo.label,
        type: campo.type,
        pertenceA: "negocio",
        negocio: null,
        contato: null,
      };
      porKey.set(campo.key, linha);
    }
    if (escopoDoCampo(campo) === "contato") linha.contato = campo;
    else linha.negocio = campo;
    linha.pertenceA = linha.negocio && linha.contato ? "ambos" : linha.contato ? "contato" : "negocio";
  }
  return [...porKey.values()];
}

/** Gera a `key` (`^[a-z][a-z0-9_]*$`, máx 40) a partir do nome. */
export function chaveDoNome(nome: string): string {
  let chave = nome
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!/^[a-z]/.test(chave)) chave = `campo_${chave}`;
  return chave.slice(0, 40).replace(/_+$/, "");
}

/** Nome para comparação: sem espaço nas pontas, sem caixa e sem acento. */
function nomeComparavel(nome: string): string {
  return nome.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

function definicoes(campo: CampoDoFormulario): CustomFieldDef[] {
  const { pertenceA, ...base } = campo;
  const saida: CustomFieldDef[] = [];
  if (pertenceA !== "contato") saida.push({ ...base });
  if (pertenceA !== "negocio") saida.push({ ...base, escopo: "contato" });
  return saida;
}

export function salvarCampo(
  campos: CustomFieldDef[],
  campo: CampoDoFormulario,
  chaveOriginal: string | null,
): { ok: true; campos: CustomFieldDef[] } | { ok: false; erro: "chave_repetida" | "teto" } {
  const outros = campos.filter((c) => c.key !== chaveOriginal);
  // A key é imutável na edição.
  const novas = definicoes(chaveOriginal === null ? campo : { ...campo, key: chaveOriginal });
  // Key repetida em QUALQUER escopo quebraria o par "Ambos" (mesmo label/type).
  if (outros.some((o) => novas.some((n) => n.key === o.key))) {
    return { ok: false, erro: "chave_repetida" };
  }
  // Dois campos com o mesmo nome no funil confundem quem preenche, mesmo com keys diferentes.
  const nome = nomeComparavel(campo.label);
  if (outros.some((o) => nomeComparavel(o.label) === nome)) {
    return { ok: false, erro: "chave_repetida" };
  }

  // Regra-fonte: camposDoFunilPatchSchema / MAX_CAMPOS_DO_NEGOCIO em lib/schemas/settings.ts.
  const doNegocio = [...outros, ...novas].filter((c) => escopoDoCampo(c) === "negocio").length;
  if (doNegocio > MAX_CAMPOS_DO_NEGOCIO) return { ok: false, erro: "teto" };

  if (chaveOriginal === null) return { ok: true, campos: [...campos, ...novas] };

  const primeiro = campos.findIndex((c) => c.key === chaveOriginal);
  if (primeiro < 0) return { ok: true, campos: [...outros, ...novas] };
  const antes = campos.slice(0, primeiro).filter((c) => c.key !== chaveOriginal).length;
  return { ok: true, campos: [...outros.slice(0, antes), ...novas, ...outros.slice(antes)] };
}

export function excluirCampo(campos: CustomFieldDef[], key: string): CustomFieldDef[] {
  return campos.filter((c) => c.key !== key);
}
