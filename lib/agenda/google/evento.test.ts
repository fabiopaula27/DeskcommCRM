import { describe, expect, it } from "vitest";
import { participantesDoAgendamento } from "./evento";

describe("participantesDoAgendamento com extras", () => {
  it("extras entram depois do contato e do convidado", () => {
    const r = participantesDoAgendamento({
      contactEmail: "a@x.com",
      guestEmail: "b@x.com",
      extras: [{ email: "c@x.com", nome: "Cris" }],
    });
    expect(r.map((p) => p.email)).toEqual(["a@x.com", "b@x.com", "c@x.com"]);
    expect(r[2]?.nome).toBe("Cris");
  });
  it("extras sem e-mail são pulados", () => {
    const r = participantesDoAgendamento({ extras: [{ email: null }, { email: "  " }, { email: "d@x.com" }] });
    expect(r.map((p) => p.email)).toEqual(["d@x.com"]);
  });
  it("e-mail repetido entre contato e usuário aparece uma vez (case-insensitive)", () => {
    const r = participantesDoAgendamento({ contactEmail: "Ana@X.com", extras: [{ email: "ana@x.com" }] });
    expect(r).toHaveLength(1);
  });
});
