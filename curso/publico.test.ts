import { describe, expect, it } from "vitest";
import { moduloEntra, prefixoDaFoto, publicoDoCurso, telaEntraNoMenu } from "./publico";

describe("público do curso", () => {
  it("cliente leva só /app, sem os módulos excluídos", () => {
    expect(moduloEntra({ id: "inbox", tela: "/app/inbox" }, "cliente")).toBe(true);
    expect(moduloEntra({ id: "admin-cobranca", tela: "/admin/cobranca" }, "cliente")).toBe(false);
    expect(moduloEntra({ id: "atualizacao", tela: "/app/settings/atualizacao" }, "cliente")).toBe(
      false,
    );
  });
  it("equipe leva tudo", () => {
    expect(moduloEntra({ id: "admin-cobranca", tela: "/admin/cobranca" }, "equipe")).toBe(true);
    expect(moduloEntra({ id: "atualizacao", tela: "/app/settings/atualizacao" }, "equipe")).toBe(
      true,
    );
  });
  it("menu do cliente recusa tela excluída", () => {
    expect(telaEntraNoMenu("/app/settings/atualizacao", "cliente")).toBe(false);
    expect(telaEntraNoMenu("/admin/marca", "cliente")).toBe(false);
    expect(telaEntraNoMenu("/app/inbox", "cliente")).toBe(true);
    expect(telaEntraNoMenu("/app/settings/atualizacao", "equipe")).toBe(true);
  });
  it("lê CURSO_PUBLICO", () => {
    expect(publicoDoCurso({})).toBe("equipe");
    expect(publicoDoCurso({ CURSO_PUBLICO: "cliente" })).toBe("cliente");
    expect(() => publicoDoCurso({ CURSO_PUBLICO: "x" })).toThrow();
  });
  it("prefixo da foto", () => {
    expect(prefixoDaFoto("/admin/marca", "/curso/", "/curso/equipe/")).toBe("/curso/equipe/");
    expect(prefixoDaFoto("/app/inbox", "/curso/", "/curso/equipe/")).toBe("/curso/");
  });
});
