import { describe, expect, it } from "vitest";
import { comConviteDaFicha, delta, type Comparison } from "./sync-model";

const ag: Parameters<typeof delta>[0] = {
  id: "a",
  organization_id: "o",
  title: "T",
  starts_at: "2026-12-10T13:00:00Z",
  ends_at: "2026-12-10T14:00:00Z",
  time_zone: "America/Sao_Paulo",
  status: "confirmed",
  location_kind: "phone",
} as Parameters<typeof delta>[0];
const converged: Comparison = { kind: "converged", shared: false, groups: [] };
const ficha = { temEmail: false, eventoJaTemOEmail: false, cancelado: false };

describe("convidados do grupo na decisão", () => {
  it("converged vira publish do grupo guest quando falta um extra no evento", () => {
    const r = comConviteDaFicha(converged, { ...ficha, extrasFaltando: true });
    expect(r.kind).toBe("publish");
    expect(r.groups).toEqual(["guest"]);
  });
  it("converged continua converged quando nenhum extra falta", () => {
    expect(comConviteDaFicha(converged, { ...ficha, extrasFaltando: false })).toEqual(converged);
  });
  it("cancelado não é promovido", () => {
    expect(comConviteDaFicha(converged, { ...ficha, cancelado: true, extrasFaltando: true }).kind).toBe("converged");
  });
  it("publish de outro grupo ganha guest quando falta extra", () => {
    const r = comConviteDaFicha({ kind: "publish", shared: false, groups: ["title"] }, { ...ficha, extrasFaltando: true });
    expect(r.groups).toEqual(["title", "guest"]);
  });
});

describe("delta com extras", () => {
  const evento = {
    attendees: [
      { email: "dono@x.com", organizer: true, responseStatus: "accepted" },
      { email: "ja@x.com", responseStatus: "accepted" },
    ],
  } as never;
  it("acrescenta os extras que faltam e preserva quem já respondeu", () => {
    const p = delta(
      { ...ag, extras: [{ email: "JA@x.com" }, { email: "novo@x.com", nome: "Novo" }, { email: null }] },
      evento,
      null,
      ["guest"],
      false,
    );
    const att = p.attendees as { email: string; responseStatus: string; displayName?: string }[];
    expect(att.map((x) => x.email)).toEqual(["dono@x.com", "ja@x.com", "novo@x.com"]);
    expect(att[1]?.responseStatus).toBe("accepted");
    expect(att[2]).toMatchObject({ responseStatus: "needsAction", displayName: "Novo" });
  });
});
