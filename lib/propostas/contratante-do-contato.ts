import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { camposDoFunil } from "@/lib/leads/campos-do-funil";
import type { createClient } from "@/lib/supabase/server";
import type { CustomFieldDef } from "@/lib/schemas/settings";

import { parteVazia, type Parte } from "./estrutura";

export type ContatoParaContrato = {
  name: string | null;
  display_name: string | null;
  phone_number: string | null;
  email: string | null;
  street?: string | null;
  number?: string | null;
  complement?: string | null;
  district?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
  custom_fields: Record<string, unknown> | null;
};

const texto = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");

function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Valor do campo personalizado: pela chave canônica e, na falta, pelo rótulo normalizado. */
function campoPersonalizado(
  contato: ContatoParaContrato,
  definicoes: CustomFieldDef[],
  chave: string,
  rotulo: string,
): string {
  const valores = contato.custom_fields ?? {};
  const direto = texto(valores[chave]);
  if (direto) return direto;
  for (const d of definicoes) {
    if (normalizar(d.label) === rotulo) {
      const v = texto(valores[d.key]);
      if (v) return v;
    }
  }
  return "";
}

/** A parte "Contratante" que o contato já sabe preencher. */
export function contratanteDoContato(contato: ContatoParaContrato, definicoes: CustomFieldDef[]): Parte {
  const parte = parteVazia();
  const nomeContato = (nomeDoContato(contato) ?? "").trim();
  const razao = campoPersonalizado(contato, definicoes, "razao_social", "razao social");
  const cnpj = campoPersonalizado(contato, definicoes, "cnpj", "cnpj");
  const cpf = campoPersonalizado(contato, definicoes, "cpf", "cpf");

  parte.nome = (razao || nomeContato).slice(0, 200);
  parte.documento = cnpj.slice(0, 40);
  // Sem razão social o contato já É o contratante: repetir o nome como representante seria ruído.
  parte.representante_nome = razao ? nomeContato.slice(0, 200) : "";
  parte.representante_cpf = cpf.slice(0, 20);
  parte.endereco = [contato.street, contato.number, contato.complement, contato.district]
    .map(texto)
    .filter(Boolean)
    .join(", ")
    .slice(0, 300);
  const cidade = texto(contato.city);
  const uf = texto(contato.state);
  parte.cidade_uf = (cidade && uf ? `${cidade}/${uf}` : cidade || uf).slice(0, 120);
  parte.cep = texto(contato.zip_code).slice(0, 20);
  parte.telefone = texto(contato.phone_number).slice(0, 40);
  parte.email = texto(contato.email).slice(0, 200);
  return parte;
}

/** Mantém o que já tem texto em `atual`; preenche só os vazios com `puxado`. */
export function completarVazios(atual: Parte, puxado: Parte): Parte {
  const saida = { ...atual };
  for (const chave of Object.keys(puxado) as Array<keyof Parte>) {
    if ((atual[chave] ?? "").trim().length === 0) saida[chave] = puxado[chave];
  }
  return saida;
}

const COLUNAS =
  "name, display_name, phone_number, email, street, number, complement, district, city, state, zip_code, custom_fields";

/** Lê o contato (da organização da sessão) e devolve a parte puxada, ou `null` se não existir. */
export async function lerContratanteDoContato(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  contactId: string,
): Promise<Parte | null> {
  const { data: contato } = await supabase
    .from("contacts")
    .select(COLUNAS)
    .eq("organization_id", orgId)
    .eq("id", contactId)
    .maybeSingle();
  if (!contato) return null;

  const { data: funis } = await supabase
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", orgId);
  const definicoes: CustomFieldDef[] = [];
  for (const f of (funis ?? []) as Array<{ settings: Record<string, unknown> | null }>) {
    for (const d of camposDoFunil(f.settings)) {
      if (!definicoes.some((x) => x.key === d.key)) definicoes.push(d);
    }
  }
  return contratanteDoContato(contato as unknown as ContatoParaContrato, definicoes);
}
