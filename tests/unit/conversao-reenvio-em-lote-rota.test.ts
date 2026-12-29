import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/v1/conversions/retry-bulk/route";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import type * as historico from "@/lib/conversoes/historico";
import { listarReenviaveis } from "@/lib/conversoes/historico";
import { listarNascimentosNaoEnviados } from "@/lib/conversoes/nascimentos-nao-enviados";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/conversoes/nascimentos-nao-enviados", async (original) => ({
  ...(await original<typeof import("@/lib/conversoes/nascimentos-nao-enviados")>()),
  listarNascimentosNaoEnviados: vi.fn(async () => []),
}));
vi.mock("@/lib/conversoes/historico", async (original) => ({
  ...(await original<typeof historico>()),
  listarReenviaveis: vi.fn(),
}));

const rpc = vi.fn();
const pedir = (corpo: unknown) =>
  POST(new Request("https://example.test/api/v1/conversions/retry-bulk", { method: "POST", body: JSON.stringify(corpo) }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(listarNascimentosNaoEnviados).mockResolvedValue([]);
  vi.mocked(requireRole).mockResolvedValue({ ok: true, org: { orgId: "org-da-sessao" }, user: { id: "admin" } } as never);
  vi.mocked(createAdminClient).mockReturnValue({ rpc } as never);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, count: 1, limit: 10 } as never);
  vi.mocked(listarReenviaveis).mockResolvedValue({
    itens: [
      { leadId: "l1", evento: "Purchase" },
      { leadId: "l2", evento: "MetaEtapa:11111111-1111-4111-8111-111111111111" },
    ],
    elegiveis: 2,
    noMinimo: false,
  });
  rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: false, error: null });
});

describe("reenvio em lote", () => {
  it("prévia não agenda nada", async () => {
    const r = await pedir({ filtros: { plataforma: "meta_ads" }, confirmar: false });
    expect(r.status).toBe(200);
    expect((await r.json()).data).toMatchObject({ elegiveis: 2, a_reenviar: 2, agendados: 0 });
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("usa a org da sessão, exige admin como a rota por linha, chama a mesma RPC e audita cada agendado", async () => {
    const r = await pedir({ filtros: { plataforma: "meta_ads", organization_id: "atacante" }, confirmar: true });
    expect(r.status).toBe(200);
    expect((await r.json()).data).toMatchObject({ agendados: 1, recusados: 1, falhas: 0, a_reenviar: 2 });
    expect(requireRole).toHaveBeenCalledWith("admin", expect.anything());
    expect(vi.mocked(listarReenviaveis).mock.calls[0]![1]).toBe("org-da-sessao");
    expect(vi.mocked(listarReenviaveis).mock.calls[0]![2]).toMatchObject({ plataforma: "meta_ads" });
    expect(rpc).toHaveBeenNthCalledWith(1, "fn_solicitar_reenvio_conversao", { p_org: "org-da-sessao", p_lead: "l1" });
    expect(rpc).toHaveBeenNthCalledWith(2, "fn_solicitar_reenvio_conversao", {
      p_org: "org-da-sessao",
      p_lead: "l2",
      p_event: "MetaEtapa:11111111-1111-4111-8111-111111111111",
    });
    expect(audit).toHaveBeenCalledOnce();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ad_conversion.retry_requested", organizationId: "org-da-sessao", resourceId: "l1" }),
    );
  });

  it("suporte sem escrita para antes de qualquer efeito", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(new Response(null, { status: 403 }) as never);
    expect((await pedir({ filtros: {}, confirmar: true })).status).toBe(403);
    expect(listarReenviaveis).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("papel insuficiente é recusado", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) } as never);
    expect((await pedir({ filtros: {}, confirmar: true })).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("auditoria não segura a resposta (fire-and-forget)", async () => {
    vi.mocked(audit).mockReturnValue(new Promise(() => {}));
    const r = await pedir({ filtros: {}, confirmar: true });
    expect(r.status).toBe(200);
    expect(audit).toHaveBeenCalledOnce();
  });

  it("prévia no teto da varredura diz \"pelo menos\"", async () => {
    vi.mocked(listarReenviaveis).mockResolvedValue({ itens: [], elegiveis: 5000, noMinimo: true });
    expect((await (await pedir({ filtros: {} })).json()).data).toMatchObject({ elegiveis: 5000, no_minimo: true });
  });

  it("limite de taxa responde 429 com Retry-After = segundos que faltam na janela", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(3600 * 1000 * 100 + 600 * 1000)); // 10 min dentro da janela de 1h
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: false, count: 11, limit: 10, window_sec: 3600 } as never);
    const r = await pedir({ filtros: {}, confirmar: true });
    vi.useRealTimers();
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("3000");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("corpo inválido é 400 antes do banco", async () => {
    expect((await pedir({ filtros: { situacao: 3 }, confirmar: "sim" })).status).toBe(400);
    expect(listarReenviaveis).not.toHaveBeenCalled();
  });

  describe("nascimentos que nunca saíram", () => {
    const etapa = "22222222-2222-4222-8222-222222222222";
    const nasc = (leadId: string, plataforma: "meta_ads" | "google_ads" = "meta_ads") => ({
      leadId,
      stageId: etapa,
      ocorridoEm: "2026-12-24T12:00:00.000Z",
      plataforma,
      evento: `MetaEtapa:${etapa}`,
    });

    it("prévia conta os nascimentos (um por negócio) sem emitir nada", async () => {
      vi.mocked(listarNascimentosNaoEnviados).mockResolvedValue([nasc("n1"), nasc("n1", "google_ads"), nasc("n2")]);
      const r = await pedir({ filtros: { periodo: "7d" } });
      expect((await r.json()).data).toMatchObject({ nunca_enviados: 2, nunca_enviados_a_enviar: 2, agendados: 0 });
      expect(rpc).not.toHaveBeenCalled();
      expect(vi.mocked(listarNascimentosNaoEnviados).mock.calls[0]![1]).toBe("org-da-sessao");
    });

    it("confirmar emite o pedido de nascimento com etapa e momento originais e audita", async () => {
      vi.mocked(listarReenviaveis).mockResolvedValue({ itens: [], elegiveis: 0, noMinimo: false });
      vi.mocked(listarNascimentosNaoEnviados).mockResolvedValue([nasc("n1")]);
      rpc.mockReset().mockResolvedValue({ data: "ev", error: null });
      const r = await pedir({ filtros: {}, confirmar: true });
      expect((await r.json()).data).toMatchObject({ nunca_enviados_agendados: 1, agendados: 1 });
      expect(rpc).toHaveBeenCalledWith(
        "emit_event",
        expect.objectContaining({
          p_organization_id: "org-da-sessao",
          p_event_type: "ad_conversion.birth_backfill_requested",
          p_entity_id: "n1",
          p_payload: { stage_id: etapa, occurred_at: "2026-12-24T12:00:00.000Z" },
        }),
      );
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({ action: "ad_conversion.birth_backfill_requested", resourceId: "n1" }),
      );
    });

    it("cabe no mesmo teto do lote, depois das linhas comuns", async () => {
      vi.mocked(listarReenviaveis).mockResolvedValue({
        itens: Array.from({ length: 199 }, (_, i) => ({ leadId: `l${i}`, evento: "Purchase" })),
        elegiveis: 199,
        noMinimo: false,
      });
      vi.mocked(listarNascimentosNaoEnviados).mockResolvedValue([nasc("n1"), nasc("n2")]);
      const r = await pedir({ filtros: {} });
      expect((await r.json()).data).toMatchObject({ nunca_enviados: 2, nunca_enviados_a_enviar: 1 });
    });

    it("prévia conta à parte os nascimentos fora do prazo da plataforma", async () => {
      vi.mocked(listarNascimentosNaoEnviados).mockImplementation(async (_a, _o, _p, _f, opcoes) => {
        opcoes?.aoFicarForaDoPrazo?.(nasc("velho"));
        opcoes?.aoFicarForaDoPrazo?.(nasc("velho", "google_ads"));
        return [nasc("n1")];
      });
      const r = await pedir({ filtros: {} });
      expect((await r.json()).data).toMatchObject({ nunca_enviados: 1, fora_do_prazo: 1 });
    });

    it("filtro de situação que exclui o não enviado não procura nascimentos", async () => {
      await pedir({ filtros: { situacao: "entregue" } });
      expect(listarNascimentosNaoEnviados).not.toHaveBeenCalled();
    });
  });
});
