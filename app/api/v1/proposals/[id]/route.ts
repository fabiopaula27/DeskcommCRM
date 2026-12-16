import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { resolverItensDaProposta } from "@/lib/propostas/itens";
import {
  MAX_PARCELAS,
  MAX_SECOES,
  VISUAIS,
  dadosDoContratoSchema,
  parcelaSchema,
  parteVazia,
  secaoLivreSchema,
  type DadosDoContrato,
  type VisualSlug,
} from "@/lib/propostas/estrutura";
import { propostaItemSchema } from "@/lib/schemas/propostas";
import { resolverAvisoDeRevisaoSeProntaOuEncerrada } from "@/lib/propostas/aviso-de-revisao";
import { createClient } from "@/lib/supabase/server";
import { sePropostasDesligadas } from "@/lib/propostas/porta";

export const dynamic = "force-dynamic";

const paramsSchema = z.object({ id: z.string().uuid() });
const patchSchema = z.object({
  revision: z.number().int().positive(),
  titulo: z.string().trim().min(1).max(200).optional(),
  condicoes: z.string().max(4000).nullable().optional(),
  valid_until: z.string().date().nullable().optional(),
  prazo_dias_uteis: z.number().int().min(1).max(365).nullable().optional(),
  pagamento: z.string().trim().max(500).nullable().optional(),
  itens: z.array(propostaItemSchema),
  tipo_documento: z.enum(["proposta", "contrato"]).optional(),
  visual_slug: z.enum(VISUAIS.map((v) => v.slug) as [VisualSlug, ...VisualSlug[]]).optional(),
  parcelas: z.array(parcelaSchema).max(MAX_PARCELAS).optional(),
  secoes: z.array(secaoLivreSchema).max(MAX_SECOES).nullable().optional(),
  contrato: dadosDoContratoSchema.nullable().optional(),
});

const CAMPOS_EDITAVEIS = [
  "titulo", "condicoes", "valid_until", "prazo_dias_uteis", "pagamento",
  "tipo_documento", "visual_slug", "parcelas", "secoes", "contrato",
] as const;

/** Serialização canônica (chaves ordenadas): o jsonb do Postgres não preserva a ordem. */
function canonico(v: unknown): string {
  if (v === undefined || v === null) return "null";
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}
function mesmoValor(a: unknown, b: unknown): boolean {
  return canonico(a) === canonico(b);
}

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const desligada = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (desligada) return desligada;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const params = paramsSchema.safeParse(await ctx.params);
  if (!params.success) {
    return fail("validation_failed", t("Campos inválidos."), 422, { requestId, details: params.error.flatten() });
  }
  const { id } = params.data;
  const supabase = await createClient();
  const { data: proposta, error: propostaError } = await supabase
    .from("crm_proposals")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();

  if (propostaError) return fail("internal_error", t("Falha ao carregar a proposta."), 500, { requestId });
  if (!proposta) return fail("not_found", t("Proposta não encontrada."), 404, { requestId });

  const { data: itens, error: itensError } = await supabase
    .from("crm_proposal_items")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("proposal_id", id)
    .order("position", { ascending: true });

  if (itensError) return fail("internal_error", t("Falha ao carregar os itens."), 500, { requestId });

  // N4 — preço ATUAL do catálogo junto do item, para o editor detectar drift.
  // Uma consulta em lote (não N): item manual (product_id nulo) nunca participa;
  // produto apagado desde então contribui com null, sem quebrar.
  const idsDeProduto = [...new Set((itens ?? []).map((it) => it.product_id).filter((pid): pid is string => pid !== null))];
  const precoAtualPorProduto = new Map<string, number>();
  if (idsDeProduto.length > 0) {
    const { data: produtos } = await supabase
      .from("catalog_products")
      .select("id, preco_cents")
      .eq("organization_id", authz.org.orgId)
      .in("id", idsDeProduto);
    for (const p of (produtos ?? []) as Array<{ id: string; preco_cents: number }>) {
      precoAtualPorProduto.set(p.id, p.preco_cents);
    }
  }
  const itensComDrift = (itens ?? []).map((it) => ({
    ...it,
    preco_catalogo_atual_cents: it.product_id ? (precoAtualPorProduto.get(it.product_id) ?? null) : null,
  }));

  return ok({ ...proposta, itens: itensComDrift }, { requestId });
}

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const desligada = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (desligada) return desligada;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const params = paramsSchema.safeParse(await ctx.params);
  if (!params.success) {
    return fail("validation_failed", t("Campos inválidos."), 422, { requestId, details: params.error.flatten() });
  }
  const { id } = params.data;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Campos inválidos."), 422, { requestId, details: parsed.error.flatten() });
  }
  const input = parsed.data;
  const supabase = await createClient();
  // D11 — a edição não muda a moeda da proposta (fora de escopo); os itens
  // são resolvidos contra a moeda JÁ GRAVADA. A leitura que falta devolve o
  // MESMO 409 ambíguo do UPDATE abaixo (convenção desta rota: nunca vazar a
  // existência para outra organização — ver teste "não altera proposta de
  // outra organização"), não o 404 do plano, de propósito.
  const { data: propostaAtual } = await supabase
    .from("crm_proposals")
    .select("moeda, contact_id, contrato, " + CAMPOS_EDITAVEIS.filter((c) => c !== "contrato").join(", "))
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!propostaAtual) {
    return fail(
      "proposal_context_stale",
      t("A proposta mudou (ou não está mais em rascunho). Recarregue antes de editar."),
      409,
      { requestId },
    );
  }
  const resolvido = await resolverItensDaProposta(supabase, authz.org.orgId, input.itens, (propostaAtual as unknown as { moeda: string }).moeda);
  if (!resolvido.ok) {
    return fail("validation_failed", t(resolvido.motivo), 422, { requestId });
  }
  // Troca para contrato sem partes gravadas nem enviadas: congela um snapshot
  // do contato da proposta (Contratante) e da organização (Contratado), ambos
  // filtrados pela organização da SESSÃO — nunca do body.
  let contratoInicial: DadosDoContrato | undefined;
  const atual = propostaAtual as unknown as { moeda: string; contact_id: string | null; contrato: unknown } & Record<string, unknown>;
  if (input.tipo_documento === "contrato" && input.contrato === undefined && atual.contrato == null) {
    contratoInicial = await snapshotDoContrato(supabase, authz.org.orgId, atual.contact_id);
  }
  // Só o que de fato mudou frente à linha lida (jsonb comparado por valor, não
  // por ordem de chaves): reenviar o formulário inteiro não polui a auditoria.
  const novoValor = (campo: (typeof CAMPOS_EDITAVEIS)[number]): unknown => {
    if (campo === "contrato" && contratoInicial) return contratoInicial;
    if (campo === "pagamento" && input.pagamento === "") return null;
    return input[campo];
  };
  const camposAlterados: string[] = CAMPOS_EDITAVEIS.filter(
    (campo) =>
      (input[campo] !== undefined || (campo === "contrato" && contratoInicial !== undefined)) &&
      !mesmoValor(novoValor(campo), atual[campo]),
  );

  const { data: proposta, error } = await supabase
    .from("crm_proposals")
    .update({
      ...(input.titulo !== undefined ? { titulo: input.titulo } : {}),
      ...(input.condicoes !== undefined ? { condicoes: input.condicoes } : {}),
      ...(input.valid_until !== undefined ? { valid_until: input.valid_until } : {}),
      ...(input.prazo_dias_uteis !== undefined ? { prazo_dias_uteis: input.prazo_dias_uteis } : {}),
      ...(input.pagamento !== undefined ? { pagamento: input.pagamento === "" ? null : input.pagamento } : {}),
      ...(input.tipo_documento !== undefined ? { tipo_documento: input.tipo_documento } : {}),
      ...(input.visual_slug !== undefined ? { visual_slug: input.visual_slug } : {}),
      ...(input.parcelas !== undefined ? { parcelas: input.parcelas } : {}),
      ...(input.secoes !== undefined ? { secoes: input.secoes } : {}),
      ...(input.contrato !== undefined ? { contrato: input.contrato } : {}),
      ...(contratoInicial ? { contrato: contratoInicial } : {}),
      total_cents: resolvido.totalCents,
      pricing_status: resolvido.pricingStatus,
      revision: input.revision + 1,
    })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .eq("revision", input.revision)
    .eq("status", "rascunho")
    .select("id, revision")
    .maybeSingle();

  if (error) return fail("internal_error", t("Falha ao editar a proposta."), 500, { requestId });
  if (!proposta) {
    return fail(
      "proposal_context_stale",
      t("A proposta mudou (ou não está mais em rascunho). Recarregue antes de editar."),
      409,
      { requestId },
    );
  }

  const { error: deleteError } = await supabase
    .from("crm_proposal_items")
    .delete()
    .eq("organization_id", authz.org.orgId)
    .eq("proposal_id", id);
  if (deleteError) return fail("internal_error", t("Falha ao remover os itens anteriores."), 500, { requestId });

  if (input.itens.length > 0) {
    const { error: insertError } = await supabase.from("crm_proposal_items").insert(
      resolvido.itens.map((it) => ({
        organization_id: authz.org.orgId,
        proposal_id: id,
        product_id: it.product_id,
        descricao: it.descricao,
        quantidade: it.quantidade,
        preco_unitario_cents: it.preco_unitario_cents,
        desconto_cents: it.desconto_cents,
        position: it.position,
      })),
    );
    if (insertError) return fail("internal_error", t("Falha ao gravar os itens."), 500, { requestId });
  }

  void resolverAvisoDeRevisaoSeProntaOuEncerrada(supabase, authz.org.orgId, id);

  void audit({
    action: "proposal.edited",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_proposals",
    resourceId: id,
    requestId,
    metadata: { campos: camposAlterados },
  });

  return ok({ id, revision: proposta.revision, total_cents: resolvido.totalCents }, { requestId });
}

/** Razão social primeiro, depois o nome de exibição; vazio quando não há nenhum. */
function nomeDaOrganizacao(o: { legal_name: string | null; display_name: string | null }): string {
  for (const bruto of [o.legal_name, o.display_name]) {
    const v = (bruto ?? "").trim();
    if (v !== "") return v;
  }
  return "";
}

async function snapshotDoContrato(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  contactId: string | null,
): Promise<DadosDoContrato> {
  const contratante = parteVazia();
  const contratado = parteVazia();
  const { data: org } = await supabase
    .from("organizations")
    .select("legal_name, display_name, cnpj")
    .eq("id", orgId)
    .maybeSingle();
  if (org) {
    const o = org as { legal_name: string | null; display_name: string | null; cnpj: string | null };
    contratado.nome = nomeDaOrganizacao(o).slice(0, 200);
    contratado.documento = (o.cnpj ?? "").slice(0, 40);
  }
  if (contactId) {
    const { data: contato } = await supabase
      .from("contacts")
      .select("name, display_name, phone_number, email")
      .eq("organization_id", orgId)
      .eq("id", contactId)
      .maybeSingle();
    if (contato) {
      const c = contato as { name: string | null; display_name: string | null; phone_number: string | null; email: string | null };
      contratante.nome = (nomeDoContato(c) ?? "").slice(0, 200);
      contratante.telefone = (c.phone_number ?? "").slice(0, 40);
      contratante.email = (c.email ?? "").slice(0, 200);
    }
  }
  return { contratante, contratado, inicio: null, termino: null };
}

/**
 * D4, item 3 da spec ("descartar a v2 em rascunho não toca na v1") — achado
 * Importante da revisão C4: não existia rota nenhuma para desistir de um
 * rascunho. Sem ela, "Revisar" por engano (ou desistência do gerente) criava
 * a v2 e ela ficava como "o" rascunho aberto do negócio para sempre (§5.3),
 * bloqueando qualquer proposta nova até alguém enviá-la — mesmo sem querer.
 * Nunca apaga: vira `cancelada` (a v1, se houver, não é tocada — ela só sai
 * de `enviada` quando uma v2 é EFETIVAMENTE enviada, send/route.ts).
 */
export async function DELETE(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const desligada = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (desligada) return desligada;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const params = paramsSchema.safeParse(await ctx.params);
  if (!params.success) {
    return fail("validation_failed", t("Campos inválidos."), 422, { requestId, details: params.error.flatten() });
  }
  const { id } = params.data;
  const supabase = await createClient();
  const { data: proposta, error } = await supabase
    .from("crm_proposals")
    .update({ status: "cancelada" })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .eq("status", "rascunho")
    .select("id")
    .maybeSingle();

  if (error) return fail("internal_error", t("Falha ao descartar a proposta."), 500, { requestId });
  if (!proposta) {
    return fail(
      "proposal_context_stale",
      t("Só é possível descartar uma proposta em rascunho."),
      409,
      { requestId },
    );
  }

  void resolverAvisoDeRevisaoSeProntaOuEncerrada(supabase, authz.org.orgId, id, { forcar: true });

  void audit({
    action: "proposal.discarded",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_proposals",
    resourceId: id,
    requestId,
  });

  return ok({ id, status: "cancelada" }, { requestId });
}
