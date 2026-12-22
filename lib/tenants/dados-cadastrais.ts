/**
 * Os DADOS CADASTRAIS da organização — uma gravação só para as duas portas que
 * os editam: a tela de Configurações do próprio tenant (`updateTenant`) e a de
 * gestão de tenants do admin da plataforma (`PATCH /api/v1/admin/tenants/[id]`).
 *
 * Duas portas com duas cópias da regra divergiriam na primeira mudança — e a
 * regra aqui não é trivial: o país só entra se tiver PERFIL REVISADO (issue
 * #1033), porque é ele que decide qual lei o PDF de acesso do titular cita.
 *
 * A escrita vai pelo service role porque a única policy de escrita de
 * `organizations` é a do admin da plataforma (ver o comentário em
 * `app/actions/settings/updateTenant.ts`). Quem chama já decidiu a autorização.
 */
import { invalidarOrg } from "@/lib/auth/cache-curto";
import { paisesOferecidos } from "@/lib/legal/perfil-do-pais";
import type { TenantInput } from "@/lib/schemas/settings";
import type { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoDaGravacao = { ok: true } | { ok: false; erro: string };

export async function gravarDadosCadastrais(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  dados: TenantInput,
): Promise<ResultadoDaGravacao> {
  const pais = dados.country ?? null;
  if (pais !== null && !paisesOferecidos().some((p) => p.codigo === pais)) {
    return { ok: false, erro: `País sem perfil revisado: ${pais}` };
  }

  const { error } = await admin
    .from("organizations")
    .update({
      display_name: dados.display_name,
      legal_name: dados.legal_name,
      cnpj: dados.cnpj ?? null,
      country: pais,
      timezone: dados.timezone,
      locale: dados.locale,
      currency: dados.currency,
      media_retention_days: dados.media_retention_days,
      media_retention_enforced: dados.media_retention_enforced,
      dpo_email: dados.dpo_email ?? null,
      privacy_policy_url: dados.privacy_policy_url ?? null,
      // Ausente = não mexe (a gestão da plataforma reenvia o schema sem estes campos).
      ...camposDaContratada(dados),
    })
    .eq("id", orgId);
  // #3696: nome, idioma, fuso, moeda e país viajam no snapshot de cada membro.
  // Aqui, e não em quem chama: a tela do tenant e a gestão da plataforma passam por este ponto.
  invalidarOrg(orgId);
  if (!error && dados.logo_url !== undefined) {
    // A URL da logo mora em `settings.documentos` (sem coluna nova). Ler e
    // regravar preserva as outras chaves de `settings`; a janela de corrida é
    // a de qualquer gravação de configuração da organização por um administrador.
    const { data: atual } = await admin.from("organizations").select("settings").eq("id", orgId).maybeSingle();
    const settings = { ...((atual?.settings as Record<string, unknown> | null) ?? {}) };
    const documentos = { ...((settings.documentos as Record<string, unknown> | undefined) ?? {}), logo_url: dados.logo_url };
    const { error: e2 } = await admin.from("organizations").update({ settings: { ...settings, documentos } }).eq("id", orgId);
    if (e2) return { ok: false, erro: e2.message };
  }
  if (error) {
    // CNPJ é único na instalação: dois tenants com o mesmo documento é erro de
    // cadastro, e a mensagem precisa dizer isso em vez do texto do Postgres.
    if (error.code === "23505") return { ok: false, erro: "cnpj_em_uso" };
    return { ok: false, erro: error.message };
  }
  return { ok: true };
}

const CAMPOS_DA_CONTRATADA = ["trade_name", "company_email", "company_phone", "company_address", "company_zip", "company_city_uf"] as const;

function camposDaContratada(dados: TenantInput): Partial<Record<(typeof CAMPOS_DA_CONTRATADA)[number], string | null>> {
  const out: Partial<Record<(typeof CAMPOS_DA_CONTRATADA)[number], string | null>> = {};
  for (const k of CAMPOS_DA_CONTRATADA) if (dados[k] !== undefined) out[k] = dados[k] ?? null;
  return out;
}
