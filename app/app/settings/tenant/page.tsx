import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";
import { alineasDoArt15Visiveis, art15DoControlador } from "@/lib/legal/art15";
import { moedaServidaOu } from "@/lib/money";
import { logoColadaDe, logoSoDosDocumentosDe } from "@/lib/propostas/marca-da-organizacao-para-pdf";
import { createClient } from "@/lib/supabase/server";
import { CampoDeImagem } from "@/components/branding/CampoDeImagem";
import { Art15Form } from "./_art15";
import { ZonaDePerigoDaOrganizacao } from "./_danger-zone";
import { InboxDaEmpresaForm } from "./_inbox";
import { TenantForm } from "./_form";
import { InterfaceDaEmpresaForm } from "./_interface";
import { camposDoNegocioDosFunis } from "@/lib/leads/compras-do-contato";

export const dynamic = "force-dynamic";

interface OrgRow {
  display_name: string;
  legal_name: string;
  cnpj: string | null;
  country: string | null;
  timezone: string;
  locale: string;
  currency: string;
  media_retention_days: number;
  media_retention_enforced: boolean;
  dpo_email: string | null;
  trade_name: string | null;
  company_email: string | null;
  company_phone: string | null;
  company_address: string | null;
  company_zip: string | null;
  company_city_uf: string | null;
  privacy_policy_url: string | null;
  /** Portas escolhidas pela EMPRESA (issue #1341). Opaco aqui: quem lê é `lerInterface`. */
  interface_settings: unknown;
  /** `settings` inteiro é lido aqui; para o cliente vai SÓ o bloco `art15`. */
  settings: unknown;
}

export default async function TenantSettingsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("organizations")
    .select(
      "display_name, legal_name, cnpj, country, timezone, locale, currency, media_retention_days, media_retention_enforced, dpo_email, trade_name, company_email, company_phone, company_address, company_zip, company_city_uf, privacy_policy_url, interface_settings, settings",
    )
    .eq("id", activeOrg.orgId)
    .maybeSingle();

  // Os campos do NEGÓCIO dos funis — a lista que a empresa escolhe para a linha
  // de "Últimas compras" (issue #3179). Leitura só de apresentação; a RLS decide
  // o que aparece. Vazia quando não há funil com campos.
  const { data: funis } = await supabase
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", activeOrg.orgId);
  const camposDeCompra = camposDoNegocioDosFunis(funis ?? []);

  const row = (data ?? null) as OrgRow | null;
  const idioma = user.idioma;
  // O bloco lido pela MESMA função que o relatório lê (`art15DoControlador`):
  // o que a tela mostra é o que o PDF vai imprimir, inclusive o `null` de quem
  // deixou a alínea em branco.
  const alineas = row ? art15DoControlador(row.settings) : null;

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("Organização", idioma)}</h1>
        <p className="text-sm text-muted-foreground">
          {traduzir("Dados da empresa, retenção de mídia, DPO. Admin only.", idioma)}
        </p>
      </header>
      {row && (
        <TenantForm
          campoDaLogo={
            <div className="flex flex-col gap-4">
              <CampoDeImagem
                rotulo={traduzir("Logo da empresa (Home)", idioma)}
                rota="/api/v1/organizacao/logo"
                urlAtual={logoColadaDe(row.settings)}
              />
              <CampoDeImagem
                rotulo={traduzir("Logo dos documentos (propostas, contratos e relatórios)", idioma)}
                rota="/api/v1/organizacao/logo?alvo=pdf"
                urlAtual={logoSoDosDocumentosDe(row.settings)}
                ajuda={traduzir("PNG ou JPG, até 512 KB. Vazio: os PDFs usam o logo da empresa.", idioma)}
              />
            </div>
          }
          initial={{
            display_name: row.display_name,
            legal_name: row.legal_name,
            cnpj: row.cnpj,
            // `null` na coluna é Brasil (migration 0277): o seletor não tem
            // opção vazia, então o país padrão aparece EXPLÍCITO. Salvar sem
            // trocar nada grava `BR` onde estava `null` — mesmo país, mesma
            // lei, mesmo calendário; o que muda é a linha deixar de depender
            // do default implícito.
            country: row.country ?? "BR",
            timezone: row.timezone,
            // `en-US` saiu da lista (nunca teve tradução). Uma linha antiga
            // com ele cai no padrão em vez de quebrar a tela.
            locale: normalizarIdioma(row.locale),
            currency: moedaServidaOu(row.currency),
            media_retention_days: row.media_retention_days,
            media_retention_enforced: row.media_retention_enforced,
            dpo_email: row.dpo_email,
            trade_name: row.trade_name,
            company_email: row.company_email,
            company_phone: row.company_phone,
            company_address: row.company_address,
            company_zip: row.company_zip,
            company_city_uf: row.company_city_uf,
            privacy_policy_url: row.privacy_policy_url,
            logo_url: logoColadaDe(row.settings),
          }}
        />
      )}
      {row && alineas && alineasDoArt15Visiveis(row.country) && (
        <Art15Form
          pais={row.country}
          initial={{
            finalidades: alineas.finalidades ?? "",
            destinatarios: alineas.destinatarios ?? "",
            prazo_conservacao: alineas.prazo_conservacao ?? "",
          }}
        />
      )}
      {row && (
        <InterfaceDaEmpresaForm
          initial={row.interface_settings}
          role={activeOrg.role}
          camposDeCompra={camposDeCompra}
        />
      )}
      {row && <InboxDaEmpresaForm initial={row.interface_settings} />}
      {row && <ZonaDePerigoDaOrganizacao displayName={row.display_name} />}
    </div>
  );
}
