import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";
import { depsReais } from "@/lib/relatorios/envio-real";
import { rodarEnviosAgendados } from "@/lib/relatorios/rodada";

vi.mock("@/lib/auth/cron-auth", () => ({ autorizaCron: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/organizacao/operante", () => ({ idsDeOrgsParadas: async () => [] }));
vi.mock("@/lib/relatorios/limpeza", () => ({ limparPdfsAntigos: async () => 0 }));
vi.mock("@/lib/relatorios/envio", () => ({ enviarRelatorio: vi.fn(async () => ({ enviado: true, falhas: [] })) }));
vi.mock("@/lib/relatorios/envio-real", () => ({
  dadosDaEmpresa: async () => ({ empresa: "Loja", tz: null, moeda: "BRL", sistema: "S", marca: { nome: "S" }, logoDocumentos: null }),
  depsReais: vi.fn(() => ({})),
}));
vi.mock("@/lib/relatorios/rodada", () => ({ rodarEnviosAgendados: vi.fn() }));

import { GET } from "./route";

const select = vi.fn();
const linha = (abas: string[] | null) => ({
  organization_id: "o1", ativo: true, frequencia: "diario", horario: "08:00", emails: [], telefones: [],
  channel_session_id: null, ultimo_periodo: null, tentativas_do_periodo: 0, abas,
});

function preparar(linhas: unknown[]) {
  const builder: Record<string, unknown> = {};
  Object.assign(builder, {
    select: (c: string) => { select(c); return builder; },
    eq: () => builder,
    order: () => builder,
    limit: async () => ({ data: linhas, error: null }),
    delete: () => builder,
    lt: async () => ({ error: null }),
  });
  vi.mocked(createAdminClient).mockReturnValue({ from: () => builder, storage: { from: () => ({}) } } as never);
  vi.mocked(rodarEnviosAgendados).mockImplementation(async (a) => {
    for (const l of a.agendamentos) await a.enviar(l, { chave: "k", de: "2026-11-01", ate: "2026-11-01", from: "", to: "" } as never, "America/Sao_Paulo");
    return { enviados: 0, falhas: 0, pulados: 0 };
  });
}

beforeEach(() => vi.clearAllMocks());

describe("cron report-schedules", () => {
  it("seleciona abas e repassa null (todas) e a lista escolhida", async () => {
    preparar([linha(null), linha(["funil"])]);
    await GET(new NextRequest("http://x/api/v1/cron/report-schedules"));
    expect(String(select.mock.calls[0]![0])).toContain("abas");
    expect(vi.mocked(depsReais).mock.calls[0]![1]).toMatchObject({ abas: null });
    expect(vi.mocked(depsReais).mock.calls[1]![1]).toMatchObject({ abas: ["funil"] });
  });
});
