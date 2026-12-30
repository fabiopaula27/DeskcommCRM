import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { conferirAnexo } from "./anexo";

const ORG = "00000000-0000-4000-8000-000000000001";
const CONV = "00000000-0000-4000-8000-0000000000c1";

function admin(objetos: Array<{ name: string; metadata: Record<string, unknown> }>) {
  const pastas: string[] = [];
  const c = {
    storage: {
      from: () => ({
        list: async (pasta: string) => {
          pastas.push(pasta);
          return { data: objetos, error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
  return { c, pastas };
}

describe("conferirAnexo", () => {
  it("recusa caminho de outra organização sem tocar o Storage", async () => {
    const { c, pastas } = admin([]);
    const r = await conferirAnexo(c, `outra-org/${CONV}/out-x.pdf`, ORG, CONV);
    expect(r).toMatchObject({ ok: false, motivo: "fora_da_conversa" });
    expect(pastas).toEqual([]);
  });

  it("recusa caminho com ..", async () => {
    const { c } = admin([]);
    const r = await conferirAnexo(c, `${ORG}/${CONV}/../../x/y.pdf`, ORG, CONV);
    expect(r.ok).toBe(false);
  });

  it("recusa objeto que não existe", async () => {
    const { c } = admin([{ name: "outro.pdf", metadata: { mimetype: "application/pdf", size: 10 } }]);
    const r = await conferirAnexo(c, `${ORG}/${CONV}/out-x.pdf`, ORG, CONV);
    expect(r).toMatchObject({ ok: false, motivo: "nao_existe" });
  });

  it("recusa mime fora da allowlist do upload e tamanho acima do teto — usando o que o Storage diz", async () => {
    const exe = admin([{ name: "out-x.exe", metadata: { mimetype: "application/x-msdownload", size: 10 } }]);
    expect(await conferirAnexo(exe.c, `${ORG}/${CONV}/out-x.exe`, ORG, CONV)).toMatchObject({ ok: false, motivo: "tipo_ou_tamanho" });
    const grande = admin([{ name: "out-x.pdf", metadata: { mimetype: "application/pdf", size: 60_000_000 } }]);
    expect(await conferirAnexo(grande.c, `${ORG}/${CONV}/out-x.pdf`, ORG, CONV)).toMatchObject({ ok: false, motivo: "tipo_ou_tamanho" });
  });

  it("aceita o objeto da conversa e devolve mime/tamanho do Storage", async () => {
    const { c, pastas } = admin([{ name: "out-x.pdf", metadata: { mimetype: "application/pdf", size: 1234 } }]);
    const r = await conferirAnexo(c, `${ORG}/${CONV}/out-x.pdf`, ORG, CONV);
    expect(r).toEqual({ ok: true, mime: "application/pdf", size: 1234 });
    expect(pastas).toEqual([`${ORG}/${CONV}`]);
  });
});
