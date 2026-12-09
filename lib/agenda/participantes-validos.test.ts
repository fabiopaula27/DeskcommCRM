import { describe, expect, it } from "vitest";

import { aoMudarPrincipal, paraEnvio, SEM_PARTICIPANTES } from "./participantes-validos";

const ana = { id: "ana", nome: "Ana", email: null };
const bia = { id: "bia", nome: "Bia", email: "b@x.com" };
const p = { contatos: [ana, bia], usuarios: [{ id: "u1", nome: "Carlos" }] };

describe("participantes-validos", () => {
  it("novo principal sai dos extras e os demais ficam", () => {
    expect(aoMudarPrincipal(p, "ana")).toEqual({ contatos: [bia], usuarios: p.usuarios });
  });
  it("principal limpo esvazia tudo", () => {
    expect(aoMudarPrincipal(p, "")).toEqual(SEM_PARTICIPANTES);
  });
  it("principal que não estava nos extras mantém o estado", () => {
    expect(aoMudarPrincipal(p, "zed")).toBe(p);
  });
  it("serviço nunca envia grupo", () => {
    expect(paraEnvio(p, { principalId: "zed", servico: true })).toEqual({});
  });
  it("sem principal não envia grupo", () => {
    expect(paraEnvio(p, { principalId: "", servico: false })).toEqual({});
  });
  it("envio nunca leva o principal nos extras", () => {
    expect(paraEnvio(p, { principalId: "ana", servico: false })).toEqual({
      extra_contact_ids: ["bia"],
      team_user_ids: ["u1"],
    });
  });
  it("lista vazia fica fora do corpo", () => {
    expect(paraEnvio({ contatos: [ana], usuarios: [] }, { principalId: "ana", servico: false })).toEqual({
      extra_contact_ids: undefined,
      team_user_ids: undefined,
    });
  });
});
