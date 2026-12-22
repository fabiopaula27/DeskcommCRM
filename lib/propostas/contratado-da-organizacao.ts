import type { SupabaseClient } from "@supabase/supabase-js";

import { parteVazia, type Parte } from "./estrutura";

/** O que a organização sabe da empresa contratada (migration 9132 + razão social/CNPJ). */
export interface OrganizacaoComoContratada {
  legal_name: string | null;
  display_name: string | null;
  cnpj: string | null;
  trade_name?: string | null;
  company_email?: string | null;
  company_phone?: string | null;
  company_address?: string | null;
  company_zip?: string | null;
  company_city_uf?: string | null;
}

const v = (x: string | null | undefined, max: number) => (x ?? "").trim().slice(0, max);

/** Contratado de proposta/contrato a partir da Organização; o que faltar fica "". */
export function contratadoDaOrganizacao(o: OrganizacaoComoContratada): Parte {
  const p = parteVazia();
  p.nome = v(o.legal_name, 200) || v(o.display_name, 200);
  p.documento = v(o.cnpj, 40);
  p.nome_fantasia = v(o.trade_name, 200);
  p.email = v(o.company_email, 200);
  p.telefone = v(o.company_phone, 40);
  p.endereco = v(o.company_address, 300);
  p.cep = v(o.company_zip, 20);
  p.cidade_uf = v(o.company_city_uf, 120);
  return p;
}

const COLUNAS =
  "legal_name, display_name, cnpj, trade_name, company_email, company_phone, company_address, company_zip, company_city_uf";

/** Lê a organização da sessão (o `orgId` vem de fonte confiável, nunca do body). */
export async function lerContratadoDaOrganizacao(supabase: SupabaseClient, orgId: string): Promise<Parte | null> {
  const { data, error } = await supabase.from("organizations").select(COLUNAS).eq("id", orgId).maybeSingle();
  if (!error) return data ? contratadoDaOrganizacao(data as OrganizacaoComoContratada) : null;
  // Banco ainda sem a 9132: razão social e CNPJ seguem chegando, como antes.
  const { data: antigo } = await supabase.from("organizations").select("legal_name, display_name, cnpj").eq("id", orgId).maybeSingle();
  return antigo ? contratadoDaOrganizacao(antigo as OrganizacaoComoContratada) : null;
}
