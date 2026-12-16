// app/api/v1/proposals/[id]/documento/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { traduzir } from "@/lib/i18n/dicionario";
import { resolverAvisoDeRevisaoSeProntaOuEncerrada } from "@/lib/propostas/aviso-de-revisao";
import { definirCaminho } from "@/lib/propostas/briefing-caminho";
import { lerSecoesEditadas, montarDocumentoDaProposta } from "@/lib/propostas/documento/documento-da-proposta";
import type { ContatoParaDocumento } from "@/lib/propostas/documento/montar-dados";
import { ondePreencher } from "@/lib/propostas/documento/rotulos-das-variaveis";
import { extrairVariaveis } from "@/lib/propostas/documento/variaveis";
import { lerSecoesLivres, MAX_SECOES, secaoLivreSchema } from "@/lib/propostas/estrutura";
import { montarEntradaDeProntidao } from "@/lib/propostas/prontidao-da-proposta";
import { sePropostasDesligadas } from "@/lib/propostas/porta";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const SEGMENTOS_PROIBIDOS = new Set(["__proto__", "constructor", "prototype"]);

const secaoSchema = z.object({
  secaoId: z.string().trim().min(1).max(100),
  // null = voltar ao texto do modelo. Texto vazio não é aceito: esvaziar uma
  // seção obrigatória sem dizer nada é pior que o [a definir] que ela tinha.
  texto: z.string().trim().min(1).max(20000).nullable(),
});
const campoSchema = z.object({
  campo: z
    .string()
    .max(200)
    .regex(/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)*$/)
    .refine((c) => !c.split(".").some((s) => SEGMENTOS_PROIBIDOS.has(s))),
  valor: z.string().trim().min(1).max(4000),
});
// Estrutura inteira das seções livres: adicionar, remover, reordenar e o
// snapshot inicial. Ids repetidos tornariam o PATCH por `secaoId` ambíguo.
const estruturaSchema = z.object({
  secoes: z
    .array(secaoLivreSchema)
    .max(MAX_SECOES)
    .refine((l) => new Set(l.map((s) => s.id)).size === l.length, { message: "IDs de seção repetidos." }),
});
const patchSchema = z.union([secaoSchema, campoSchema, estruturaSchema]);

type Ctx = { params: Promise<{ id: string }> };
type Admin = ReturnType<typeof createAdminClient>;

interface LinhaDaProposta {
  id: string;
  organization_id: string;
  status: string;
  template_slug: string | null;
  template_slug_sugerido: string | null;
  briefing_json: unknown;
  secoes_editadas: unknown;
  secoes: unknown;
  tipo_documento: string | null;
  contrato: unknown;
  pricing_status: "missing" | "catalog" | "manual" | "custom" | "approved";
  contact_id: string | null;
  titulo: string | null;
  prazo_dias_uteis: number | null;
  pagamento: string | null;
  valid_until: string | null;
  total_cents: number;
  moeda: string;
  created_at: string;
}

async function buscarProposta(admin: Admin, orgId: string, id: string): Promise<LinhaDaProposta | null> {
  const { data } = await admin
    .from("crm_proposals")
    .select("*")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  return (data as LinhaDaProposta | null) ?? null;
}

async function buscarContato(admin: Admin, orgId: string, contactId: string | null): Promise<ContatoParaDocumento | null> {
  if (!contactId) return null;
  const { data } = await admin
    .from("contacts")
    .select("name, display_name")
    .eq("organization_id", orgId)
    .eq("id", contactId)
    .maybeSingle();
  return (data as ContatoParaDocumento | null) ?? null;
}

/**
 * UPDATE de rascunho com a trava NO WHERE: a checagem de status na leitura não
 * vale se a proposta foi enviada entre a leitura e a escrita. `atualizou` é
 * falso quando nenhuma linha casou (virou não-rascunho no meio).
 */
async function atualizarRascunho(
  admin: Admin,
  orgId: string,
  id: string,
  mudanca: Record<string, unknown>,
): Promise<{ error: boolean; atualizou: boolean }> {
  const { data, error } = await admin
    .from("crm_proposals")
    .update(mudanca)
    .eq("organization_id", orgId)
    .eq("id", id)
    .eq("status", "rascunho")
    .select("id");
  return { error: Boolean(error), atualizou: (data ?? []).length > 0 };
}

const MSG_NAO_RASCUNHO = "Só é possível editar o documento de uma proposta em rascunho.";

function comoObjeto(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {};
}

export async function GET(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const desligada = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (desligada) return desligada;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;
  const admin = createAdminClient();

  const proposta = await buscarProposta(admin, authz.org.orgId, id);
  if (!proposta) return fail("not_found", t("Proposta não encontrada."), 404, { requestId });

  const base = {
    status: proposta.status,
    modeloSlug: proposta.template_slug,
    modeloSlugSugerido: proposta.template_slug_sugerido,
    secoes: [] as unknown[],
    variaveisFaltando: [] as string[],
    camposFaltando: [] as unknown[],
    temSecaoEditada: Object.keys(lerSecoesEditadas(proposta.secoes_editadas)).length > 0,
    prontidao: null as unknown,
    resumoComercial: null,
  };
  // `?fonte=modelo`: as seções do MODELO da proposta (sem seções livres nem
  // reescritas), só leitura — é de onde o painel tira o texto de uma seção
  // adicionada com o mesmo título, mesmo depois que `secoes` deixou de ser nula.
  if (new URL(req.url).searchParams.get("fonte") === "modelo") {
    if (!proposta.template_slug) return ok({ secoes: [] }, { requestId });
    const contatoDoModelo = await buscarContato(admin, authz.org.orgId, proposta.contact_id);
    const doModelo = await montarDocumentoDaProposta(
      admin,
      authz.org.orgId,
      { ...proposta, secoes: null, secoes_editadas: null },
      contatoDoModelo,
    );
    return ok({ secoes: doModelo?.secoes ?? [] }, { requestId });
  }

  if (!proposta.template_slug && lerSecoesLivres(proposta.secoes) === null) return ok(base, { requestId });

  const contato = await buscarContato(admin, authz.org.orgId, proposta.contact_id);
  const documento = await montarDocumentoDaProposta(admin, authz.org.orgId, proposta, contato);
  if (!documento) return ok(base, { requestId });

  const { data: itens } = await admin
    .from("crm_proposal_items")
    .select("preco_unitario_cents")
    .eq("organization_id", authz.org.orgId)
    .eq("proposal_id", id);
  const temItensComPreco = (itens ?? []).length > 0 && (itens ?? []).every((it) => it.preco_unitario_cents !== null);

  const prontidao = montarEntradaDeProntidao(
    {
      contact_id: proposta.contact_id,
      titulo: proposta.titulo,
      pricing_status: proposta.pricing_status,
      prazo_dias_uteis: proposta.prazo_dias_uteis,
      pagamento: proposta.pagamento,
      valid_until: proposta.valid_until,
      briefing_json: proposta.briefing_json,
      tipo_documento: proposta.tipo_documento,
      contrato: proposta.contrato,
    },
    temItensComPreco,
  );

  return ok(
    {
      ...base,
      modeloSlug: documento.modelo?.slug ?? proposta.template_slug,
      secoes: documento.secoes,
      variaveisFaltando: documento.pendencias,
      camposFaltando: documento.camposFaltando,
      prontidao,
    },
    { requestId },
  );
}

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const desligada = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (desligada) return desligada;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const repetidos = parsed.error.issues.some((i) => i.message === "IDs de seção repetidos.");
    return fail("validation_failed", t(repetidos ? "IDs de seção repetidos." : "Campos inválidos."), 422, { requestId });
  }

  const admin = createAdminClient();
  const proposta = await buscarProposta(admin, authz.org.orgId, id);
  if (!proposta) return fail("not_found", t("Proposta não encontrada."), 404, { requestId });
  // Achado do plano M6 que ficou sem dono: editar uma proposta já enviada
  // mudava a tela sem mudar o que o cliente recebeu.
  if (proposta.status !== "rascunho") {
    return fail("proposal_context_stale", t(MSG_NAO_RASCUNHO), 409, { requestId });
  }

  if ("campo" in parsed.data) {
    const { campo, valor } = parsed.data;
    const contato = await buscarContato(admin, authz.org.orgId, proposta.contact_id);
    const documento = await montarDocumentoDaProposta(admin, authz.org.orgId, proposta, contato);
    if (!documento) {
      return fail("validation_failed", t("Escolha o modelo da proposta antes de preencher campos."), 422, { requestId });
    }
    const corpos = documento.modelo
      ? documento.modelo.sections.map((s) => s.body)
      : (lerSecoesLivres(proposta.secoes) ?? []).map((s) => s.texto);
    const variaveisDoModelo = new Set(corpos.flatMap((b) => extrairVariaveis(b)));
    if (!variaveisDoModelo.has(campo) || ondePreencher(campo) !== "briefing") {
      return fail("validation_failed", t("Este campo não se preenche por aqui."), 422, { requestId });
    }

    const briefing = definirCaminho(comoObjeto(proposta.briefing_json), campo, valor);
    const r = await atualizarRascunho(admin, authz.org.orgId, id, { briefing_json: briefing });
    if (r.error) return fail("internal_error", t("Falha ao salvar o campo."), 500, { requestId });
    if (!r.atualizou) return fail("proposal_context_stale", t(MSG_NAO_RASCUNHO), 409, { requestId });

    void resolverAvisoDeRevisaoSeProntaOuEncerrada(admin, authz.org.orgId, id);
    void audit({
      action: "proposal.documento_campo_preenchido",
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "crm_proposals",
      resourceId: id,
      requestId,
      metadata: { campo },
    });
    return ok({ campo }, { requestId });
  }

  if ("secoes" in parsed.data) {
    const lista = parsed.data.secoes;
    const r = await atualizarRascunho(admin, authz.org.orgId, id, { secoes: lista });
    if (r.error) return fail("internal_error", t("Falha ao salvar as seções."), 500, { requestId });
    if (!r.atualizou) return fail("proposal_context_stale", t(MSG_NAO_RASCUNHO), 409, { requestId });

    void resolverAvisoDeRevisaoSeProntaOuEncerrada(admin, authz.org.orgId, id);
    void audit({
      action: "proposal.documento_editado",
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "crm_proposals",
      resourceId: id,
      requestId,
      metadata: { estrutura: true, total: lista.length },
    });
    return ok({ secoes: lista }, { requestId });
  }

  const { secaoId, texto } = parsed.data;
  const livres = lerSecoesLivres(proposta.secoes);
  if (livres !== null) {
    // Seção livre não tem "texto do modelo" para onde voltar.
    if (texto === null) {
      return fail("validation_failed", t("Seção livre não tem texto original para restaurar."), 422, { requestId });
    }
    if (!livres.some((s) => s.id === secaoId)) {
      return fail("not_found", t("Seção não encontrada."), 404, { requestId });
    }
    const novas = livres.map((s) => (s.id === secaoId ? { ...s, texto } : s));
    const r = await atualizarRascunho(admin, authz.org.orgId, id, { secoes: novas });
    if (r.error) return fail("internal_error", t("Falha ao salvar a seção."), 500, { requestId });
    if (!r.atualizou) return fail("proposal_context_stale", t(MSG_NAO_RASCUNHO), 409, { requestId });

    void resolverAvisoDeRevisaoSeProntaOuEncerrada(admin, authz.org.orgId, id);
    void audit({
      action: "proposal.documento_editado",
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "crm_proposals",
      resourceId: id,
      requestId,
      metadata: { secaoId, restaurada: false },
    });
    return ok({ secoes: novas }, { requestId });
  }

  const editadas = lerSecoesEditadas(proposta.secoes_editadas);
  if (texto === null) delete editadas[secaoId];
  else editadas[secaoId] = texto;
  const secoesEditadas = Object.keys(editadas).length > 0 ? editadas : null;

  const r = await atualizarRascunho(admin, authz.org.orgId, id, { secoes_editadas: secoesEditadas });
  if (r.error) return fail("internal_error", t("Falha ao salvar a seção."), 500, { requestId });
  if (!r.atualizou) return fail("proposal_context_stale", t(MSG_NAO_RASCUNHO), 409, { requestId });

  void resolverAvisoDeRevisaoSeProntaOuEncerrada(admin, authz.org.orgId, id);
  void audit({
    action: "proposal.documento_editado",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_proposals",
    resourceId: id,
    requestId,
    metadata: { secaoId, restaurada: texto === null },
  });

  return ok({ secoesEditadas }, { requestId });
}
