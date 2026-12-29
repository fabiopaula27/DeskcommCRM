/**
 * POST /api/v1/cobranca/servicos/[id]/contratar — o "Contratar" do menu
 * Serviços (migration 9141). Admin da org (sessão; a org nunca vem do corpo),
 * `Idempotency-Key` UUID obrigatório (o clique duplo devolve a MESMA url, sem
 * segunda cobrança), limite de 10/min por org (a chave do provedor é uma só
 * para a instalação). Serviço de outra org → 404, nunca 403.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { chaveDaRequisicao, comIdempotencia } from "@/lib/api/idempotency";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { limiteDoProvedorPorOrg, recusaDoProvedor } from "@/lib/cobranca/falhas";
import { ErroDoProvedor } from "@/lib/cobranca/provedores/contrato";
import { contratarServico, type CodigoDaRecusa } from "@/lib/cobranca/servicos/contratar";
import { env } from "@/lib/env";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ENDPOINT = "POST /api/v1/cobranca/servicos/contratar";

const corpoSchema = z.strictObject({
  parcelas: z.number().int().min(1).max(12),
  /** CPF ou CNPJ de quem paga. Vai ao provedor e NÃO é guardado (LGPD). */
  documento: z.string().max(32).optional(),
});

const RECUSAS: Record<CodigoDaRecusa, { status: number; message: string }> = {
  not_found: { status: 404, message: "Serviço não encontrado." },
  cobranca_nao_configurada: {
    status: 409,
    message: "O pagamento ainda não foi configurado pelo seu fornecedor.",
  },
  documento_obrigatorio: {
    status: 422,
    message:
      "Informe o CPF ou CNPJ de quem paga: o provedor de pagamento exige para emitir a cobrança.",
  },
  documento_invalido: { status: 422, message: "Confira o CPF ou CNPJ: os dígitos não batem." },
  empresa_sem_email: { status: 409, message: "A empresa ainda não tem administrador com e-mail." },
  ja_contratado: { status: 409, message: "Você já contratou este serviço." },
  parcelas_invalidas: {
    status: 422,
    message: "Número de parcelas fora do permitido para este serviço.",
  },
};

type Resposta =
  | { contratacao_id: string; url: string }
  | {
      erro: CodigoDaRecusa | "provedor";
      status: number;
      code: string;
      message: string;
      url?: string | null;
    };

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", {
    requestId,
    resource: "cobranca_servicos",
    permiteOrgSuspensa: true,
  });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca")))
    return fail("not_found", "Not found", 404, { requestId });
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success)
    return fail("not_found", RECUSAS.not_found.message, 404, { requestId });

  const chave = chaveDaRequisicao(req);
  if (chave === null || !z.string().uuid().safeParse(chave).success) {
    return fail("validation_error", "Idempotency-Key (UUID) é obrigatório.", 400, { requestId });
  }
  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success)
    return fail("validation_failed", "Pedido inválido.", 400, {
      requestId,
      details: corpo.error.flatten(),
    });
  const orgId = authz.org.orgId;

  if (!(await limiteDoProvedorPorOrg(orgId))) {
    return fail(
      "rate_limited",
      "Muitas tentativas seguidas. Aguarde um minuto e tente de novo.",
      429,
      { requestId, headers: { "Retry-After": "60" } },
    );
  }

  const sessao = await createClient();
  let desfecho: Awaited<ReturnType<typeof comIdempotencia<Resposta>>>;
  try {
    desfecho = await comIdempotencia<Resposta>({
      db: sessao,
      organizationId: orgId,
      endpoint: ENDPOINT,
      chave,
      // O documento não entra na identidade (nem em hash): só se veio ou não.
      corpo: {
        servico_id: id,
        parcelas: corpo.data.parcelas,
        com_documento: corpo.data.documento !== undefined,
      },
      executar: async () => {
        try {
          const r = await contratarServico(admin, {
            orgId,
            servicoId: id,
            parcelas: corpo.data.parcelas,
            documento: corpo.data.documento ?? null,
            ator: authz.user.id,
            urlDeVolta: `${(env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "")}/app/settings/servicos`,
            chaveIdempotencia: chave,
          });
          if (!r.ok) {
            const recusa = RECUSAS[r.codigo];
            const url = r.codigo === "ja_contratado" ? r.url : undefined;
            return {
              resposta: {
                erro: r.codigo,
                status: recusa.status,
                code: r.codigo,
                message: recusa.message,
                ...(url !== undefined ? { url } : {}),
              },
              status: recusa.status,
            };
          }
          void audit({
            action: "cobranca.servico_contratado",
            actorUserId: authz.user.id,
            organizationId: orgId,
            resourceType: "cobranca_servico_contratacao",
            resourceId: r.contratacaoId,
            requestId,
            metadata: { servico_id: id, parcelas: corpo.data.parcelas },
          });
          return { resposta: { contratacao_id: r.contratacaoId, url: r.url }, status: 201 };
        } catch (e) {
          // Falha interna não vira recibo: a mesma chave tenta de novo, em vez de
          // o cliente clicar outra vez com chave nova e abrir uma 2ª cobrança.
          if (!(e instanceof ErroDoProvedor)) throw e;
          const r = recusaDoProvedor(e);
          return {
            resposta: { erro: "provedor", status: r.status, code: r.code, message: r.message },
            status: r.status,
          };
        }
      },
    });
  } catch (e) {
    logger.error("cobranca.servico_contratar_falhou", {
      requestId,
      organizationId: orgId,
      erro: e instanceof Error ? e.message : "desconhecido",
    });
    return fail(
      "internal_error",
      "Não foi possível contratar agora. Tente de novo em instantes.",
      500,
      { requestId },
    );
  }

  if (desfecho.tipo === "conflito") {
    return fail("idempotency_conflict", "Esta chave já foi usada com outro pedido.", 409, {
      requestId,
    });
  }
  if (desfecho.tipo === "em_curso") {
    return fail(
      "idempotency_in_progress",
      "Ainda estamos gerando o pagamento. Aguarde alguns segundos.",
      409,
      { requestId },
    );
  }
  const resposta = desfecho.resposta;
  if ("erro" in resposta) {
    const details = resposta.url !== undefined ? { url: resposta.url } : undefined;
    return fail(resposta.code, resposta.message, resposta.status, {
      requestId,
      ...(details ? { details } : {}),
    });
  }
  return ok(resposta, { status: 201, requestId });
}
