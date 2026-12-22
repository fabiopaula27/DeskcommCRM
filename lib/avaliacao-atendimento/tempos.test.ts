import { describe, expect, it } from "vitest";
import { calcularTempos, funcionarioAvaliado, temEquipeECliente, type MensagemAvaliada } from "./tempos";

const m = (id: string, autor: MensagemAvaliada["autor"], hhmm: string, user_id: string | null = null): MensagemAvaliada => ({
  id,
  autor,
  user_id,
  criado_em: `2026-12-22T${hhmm}:00.000Z`,
});

describe("calcularTempos", () => {
  it("sequência fixa: primeira 300, média 750, maior 1200", () => {
    const r = calcularTempos([m("1", "cliente", "10:00"), m("2", "equipe", "10:05", "u1"), m("3", "cliente", "10:10"), m("4", "equipe", "10:30", "u1")]);
    expect(r).toEqual({ primeira_resposta_s: 300, media_resposta_s: 750, maior_espera_s: 1200, mensagens_cliente: 2, mensagens_equipe: 2 });
  });
  it("só o primeiro cliente após uma resposta inicia a espera", () => {
    const r = calcularTempos([m("1", "cliente", "10:00"), m("2", "cliente", "10:02"), m("3", "ia", "10:06")]);
    expect(r.primeira_resposta_s).toBe(360);
    expect(r.mensagens_cliente).toBe(2);
    expect(r.mensagens_equipe).toBe(0);
  });
  it("sem resposta devolve null", () => {
    const r = calcularTempos([m("1", "cliente", "10:00")]);
    expect(r.primeira_resposta_s).toBeNull();
    expect(r.media_resposta_s).toBeNull();
    expect(r.maior_espera_s).toBeNull();
  });
  it("ordena por data antes de calcular", () => {
    const r = calcularTempos([m("2", "equipe", "10:05", "u1"), m("1", "cliente", "10:00")]);
    expect(r.primeira_resposta_s).toBe(300);
  });
});

describe("timestamp inválido", () => {
  it("é ignorado, sem NaN", () => {
    const r = calcularTempos([m("1", "cliente", "10:00"), { ...m("x", "equipe", "10:01", "u"), criado_em: "lixo" }, m("2", "equipe", "10:05", "u")]);
    expect(r.primeira_resposta_s).toBe(300);
    expect(r.media_resposta_s).toBe(300);
  });
});

describe("funcionarioAvaliado", () => {
  it("o user_id com mais mensagens da equipe", () => {
    expect(funcionarioAvaliado([m("1", "equipe", "10:00", "a"), m("2", "equipe", "10:01", "b"), m("3", "equipe", "10:02", "b")])).toBe("b");
  });
  it("empate → o mais recente", () => {
    expect(funcionarioAvaliado([m("1", "equipe", "10:00", "a"), m("2", "equipe", "10:01", "b")])).toBe("b");
  });
  it("ignora IA, cliente e user_id nulo", () => {
    expect(funcionarioAvaliado([m("1", "ia", "10:00"), m("2", "cliente", "10:01"), m("3", "equipe", "10:02", null)])).toBeNull();
  });
});

describe("temEquipeECliente", () => {
  it("falso só com IA", () => {
    expect(temEquipeECliente([m("1", "cliente", "10:00"), m("2", "ia", "10:01")])).toBe(false);
  });
  it("verdadeiro com cliente e equipe", () => {
    expect(temEquipeECliente([m("1", "cliente", "10:00"), m("2", "equipe", "10:01", "u")])).toBe(true);
  });
  it("falso sem cliente", () => {
    expect(temEquipeECliente([m("2", "equipe", "10:01", "u")])).toBe(false);
  });
});
