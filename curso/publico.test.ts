import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MODULOS_FORA_DO_CLIENTE,
  moduloEntra,
  prefixoDaFoto,
  publicoDoCurso,
  telaEntraNoMenu,
} from "./publico";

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
  it("toda exclusão tem módulo e sua tela sai do menu", () => {
    const pasta = path.join(path.dirname(fileURLToPath(import.meta.url)), "licoes");
    for (const id of MODULOS_FORA_DO_CLIENTE) {
      const m = JSON.parse(readFileSync(path.join(pasta, `${id}.json`), "utf8")) as {
        id: string;
        tela: string;
      };
      expect(m.id).toBe(id);
      expect(telaEntraNoMenu(m.tela, "cliente")).toBe(false);
    }
  });
});
