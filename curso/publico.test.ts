import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MODULOS_FORA_DO_CLIENTE,
  fotoSoDaEquipe,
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
  it("foto só da equipe: tela do Admin ou módulo fora do cliente", () => {
    expect(fotoSoDaEquipe({ id: "admin-marca", tela: "/admin/marca" })).toBe(true);
    expect(fotoSoDaEquipe({ id: "m", tela: "/admin" })).toBe(true);
    expect(fotoSoDaEquipe({ id: "atualizacao", tela: "/app/settings/atualizacao" })).toBe(true);
    expect(fotoSoDaEquipe({ id: "inbox", tela: "/app/inbox" })).toBe(false);
    for (const id of MODULOS_FORA_DO_CLIENTE) {
      expect(fotoSoDaEquipe({ id, tela: "/app/qualquer" }), id).toBe(true);
    }
  });
  it("prefixo da foto segue a mesma regra; jornada (sem módulo) fica na base", () => {
    const b = ["/curso/", "/curso/equipe/"] as const;
    expect(prefixoDaFoto({ id: "admin-marca", tela: "/admin/marca" }, ...b)).toBe("/curso/equipe/");
    expect(prefixoDaFoto({ id: "m", tela: "/admin" }, ...b)).toBe("/curso/equipe/");
    expect(prefixoDaFoto({ id: "atualizacao", tela: "/app/settings/atualizacao" }, ...b)).toBe(
      "/curso/equipe/",
    );
    expect(prefixoDaFoto({ id: "inbox", tela: "/app/inbox" }, ...b)).toBe("/curso/");
    expect(prefixoDaFoto(undefined, ...b)).toBe("/curso/");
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
