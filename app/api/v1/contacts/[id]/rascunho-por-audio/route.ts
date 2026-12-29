/**
 * POST /api/v1/contacts/[id]/rascunho-por-audio — áudio ditado → rascunho de
 * tarefa ou de agendamento. multipart: `audio` + `tipo` ("tarefa"|"agendamento").
 *
 * Transcreve com a escada da organização (a mesma das anotações) e pede ao
 * modelo da organização os campos. NADA é salvo: a resposta só preenche o
 * formulário, que a pessoa confere. Sem transcritor: 409 com motivo. Sem
 * modelo de IA ou resposta ilegível: devolve a transcrição e campos vazios.
 */
import { randomUUID } from "node:crypto";

import { generateText } from "ai";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { chamarModeloMedido, rastroDoModeloResolvido } from "@/lib/ai/chamada-medida";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { TokensEsgotadosError } from "@/lib/cobranca/gate-de-tokens";
import { DEFAULT_CLASSIFIER_MODEL } from "@/lib/ai/gateway";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { LIMITE_DO_AUDIO_BYTES, mimeBase, recusaDoAudio } from "@/lib/contatos/anotacoes";
import {
  agoraNoFuso,
  instrucoesDoRascunho,
  lerRascunho,
  rascunhoDeAgendamentoSchema,
  rascunhoDeTarefaSchema,
  type TipoDeRascunho,
} from "@/lib/contatos/rascunho-por-audio";
import { logger } from "@/lib/logger";
import { depsReaisDoTranscritor, transcritorDaOrganizacao } from "@/lib/messaging/media/transcritor-da-organizacao";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

import { contextoDasAnotacoes, type Ctx } from "../notes/_comum";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function POST(req: NextRequest, ctx: Ctx) {
  const requestId = randomUUID();
  const c = await contextoDasAnotacoes(ctx, requestId, "agent");
  if (!c.ok) return c.response;

  if (Number(req.headers.get("content-length") ?? 0) > LIMITE_DO_AUDIO_BYTES + 64 * 1024) {
    return fail("validation_failed", "Áudio grande demais (máx. 25 MB).", 413, { requestId });
  }
  const form = await req.formData().catch(() => null);
  const tipoBruto = form?.get("tipo");
  const tipo: TipoDeRascunho | null = tipoBruto === "tarefa" || tipoBruto === "agendamento" ? tipoBruto : null;
  if (!tipo) return fail("validation_failed", "Diga se é tarefa ou agendamento.", 400, { requestId });
  const arquivo = form?.get("audio");
  const file = arquivo instanceof File ? arquivo : null;
  const recusa = recusaDoAudio(file);
  if (recusa || !file) {
    return fail("validation_failed", recusa?.mensagem ?? "Envie um áudio.", recusa?.status ?? 400, { requestId });
  }

  const { transcriber, motivo } = await transcritorDaOrganizacao(c.orgId, await depsReaisDoTranscritor());
  if (!transcriber) {
    logger.info("[rascunho-por-audio] sem transcritor", { organization_id: c.orgId, motivo });
    return fail("transcription_unavailable", "A empresa não tem IA de áudio configurada. Preencha à mão.", 409, { requestId });
  }
  let transcricao = "";
  try {
    transcricao = (await transcriber.transcribe(Buffer.from(await file.arrayBuffer()), mimeBase(file.type))).trim();
  } catch (err) {
    logger.warn("[rascunho-por-audio] transcrição falhou", { organization_id: c.orgId, error: err instanceof Error ? err.message : String(err) });
    return fail("transcription_failed", "Não consegui entender o áudio. Tente gravar de novo.", 502, { requestId });
  }
  if (!transcricao) return fail("transcription_failed", "O áudio veio sem fala. Tente gravar de novo.", 422, { requestId });

  const schema = tipo === "tarefa" ? rascunhoDeTarefaSchema : rascunhoDeAgendamentoSchema;
  const vazio = schema.parse({});
  const { data: org } = await c.supabase.from("organizations").select("timezone").eq("id", c.orgId).maybeSingle();
  const fuso = fusoUtilizavel((org as { timezone?: string | null } | null)?.timezone);

  const modelo = await resolverModeloDoPonto("draft_suggestion", c.orgId, DEFAULT_CLASSIFIER_MODEL, {
    naFaltaUsarOPadraoDaOrganizacao: true,
  }).catch(() => null);
  if (!modelo) return ok({ transcricao, campos: { ...vazio, titulo: transcricao.slice(0, 200) }, iaPreencheu: false }, { requestId });

  try {
    // Tokens esgotados caem no mesmo catch: o rascunho volta sem IA, à mão.
    const r = await chamarModeloMedido(
      rastroDoModeloResolvido(getSkillsPool(), modelo, {
        organizationId: c.orgId,
        purpose: "draft_suggestion",
        contactId: c.contatoId,
      }),
      () =>
        generateText({
          model: modelo.model,
          system: instrucoesDoRascunho(tipo, agoraNoFuso(new Date(), fuso)),
          prompt: transcricao,
          maxOutputTokens: 400,
        }),
    );
    const campos = lerRascunho(r.text, schema);
    return ok({ transcricao, campos: { ...campos, titulo: campos.titulo || transcricao.slice(0, 200) }, iaPreencheu: Boolean(campos.titulo) }, { requestId });
  } catch (err) {
    logger.warn("[rascunho-por-audio] IA falhou", { organization_id: c.orgId, error: err instanceof Error ? err.message : String(err) });
    return ok(
      {
        transcricao,
        campos: { ...vazio, titulo: transcricao.slice(0, 200) },
        iaPreencheu: false,
        // A tela explica que a cota do plano acabou, em vez de "a IA não preencheu".
        ...(err instanceof TokensEsgotadosError ? { motivo: "tokens_esgotados" as const } : {}),
      },
      { requestId },
    );
  }
}
