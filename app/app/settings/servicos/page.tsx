import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

import { ServicosDoCliente } from "./_cliente";

export const dynamic = "force-dynamic";

/**
 * Serviços › Contratar serviços (migration 9141): o catálogo que o revendedor
 * cadastrou em Cobrança › Serviços e as contratações da empresa. Admin da
 * organização, como Plano e cobrança. Com a cobrança desligada na instalação,
 * a tela diz que não há serviços — sem 404, porque a porta é fixa no menu.
 */
export default async function ServicosPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg || ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }
  const idioma = user.idioma;
  const ligada = await moduloLigado(createAdminClient(), "cobranca");
  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        {/* Mesmo nome do item de menu (catalogo.ts): a mensagem de limite manda para cá. */}
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("Serviços", idioma)}</h1>
        <p className="text-sm text-muted-foreground">
          {traduzir("Contrate tokens, usuários adicionais e serviços do seu fornecedor.", idioma)}
        </p>
      </header>
      {ligada ? (
        <ServicosDoCliente />
      ) : (
        <p className="text-sm text-muted-foreground">{traduzir("Nenhum serviço disponível nesta instalação.", idioma)}</p>
      )}
    </div>
  );
}
