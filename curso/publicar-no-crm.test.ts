import { describe, expect, it } from "vitest";

import { conferirCursoDoCliente, separarFotos } from "./publicar-no-crm";

const html = (dados: unknown, extra = "") =>
  `<html>${extra}<script id="dados" type="application/json">${JSON.stringify(dados)}</script></html>`;

describe("separarFotos", () => {
  it("separa fotos da equipe das do app, e jornada (sem módulo) vai para o app", () => {
    const modulos: Record<string, { id: string; tela: string }> = {
      "admin-marca": { id: "admin-marca", tela: "/admin/marca" },
      inbox: { id: "inbox", tela: "/app/inbox" },
      atualizacao: { id: "atualizacao", tela: "/app/settings/atualizacao" },
    };
    const r = separarFotos(
      {
        "admin-marca--x--p1": { foto: "/curso/capturas/admin-marca--x--p1.jpg" },
        "inbox--conhecendo-a-tela--p1": { foto: "capturas/inbox--conhecendo-a-tela--p1.jpg" },
        "atualizacao--versao--p1": { foto: "/curso/equipe/capturas/atualizacao--versao--p1.jpg" },
        "demo-advocacia-consulta--historia--chegada": { foto: "capturas/j.jpg" },
      },
      (chave) => modulos[chave.split("--")[0] ?? chave],
    );
    expect(r.equipe).toEqual(["admin-marca--x--p1.jpg", "atualizacao--versao--p1.jpg"]);
    expect(r.app).toEqual(["inbox--conhecendo-a-tela--p1.jpg", "j.jpg"]);
  });
});

describe("separarFotos (chave desconhecida e /admin exato)", () => {
  it("chave sem módulo e sem prefixo demo- lança", () => {
    expect(() => separarFotos({ "x--y--z": { foto: "a.jpg" } }, () => undefined)).toThrow(
      /x--y--z/,
    );
  });
  it("tela /admin exata conta como da equipe", () => {
    const r = separarFotos({ "m--l--p": { foto: "a.jpg" } }, () => ({ id: "m", tela: "/admin" }));
    expect(r.equipe).toEqual(["a.jpg"]);
  });
});

describe("conferirCursoDoCliente", () => {
  it("lança com #m.admin- no HTML", () => {
    expect(() =>
      conferirCursoDoCliente(html({ modulos: [] }, '<a href="#m.admin-x">x</a>')),
    ).toThrow(/admin-/);
  });
  it("lança com tela /admin exata", () => {
    expect(() =>
      conferirCursoDoCliente(html({ modulos: [{ id: "a", tela: "/admin" }] })),
    ).toThrow();
  });
  it("lança com módulo do Admin", () => {
    expect(() =>
      conferirCursoDoCliente(
        html({ modulos: [{ id: "admin-cobranca", tela: "/admin/cobranca" }] }),
      ),
    ).toThrow(/admin-cobranca/);
  });
  it("lança com módulo fora do cliente", () => {
    expect(() =>
      conferirCursoDoCliente(html({ modulos: [{ id: "atualizacao", tela: "/app/atualizacao" }] })),
    ).toThrow(/atualizacao/);
  });
  it("lança com referência a /curso/equipe/", () => {
    expect(() =>
      conferirCursoDoCliente(html({ modulos: [] }, '<img src="/curso/equipe/capturas/a.jpg">')),
    ).toThrow(/equipe/);
  });
  it("passa com só /app/inbox", () => {
    expect(() =>
      conferirCursoDoCliente(html({ modulos: [{ id: "inbox", tela: "/app/inbox" }] })),
    ).not.toThrow();
  });
});
