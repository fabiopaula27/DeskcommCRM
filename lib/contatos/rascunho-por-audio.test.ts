import { describe, expect, it } from "vitest";

import {
  agoraNoFuso,
  escolherServico,
  lerRascunho,
  modalidadeDoServico,
  rascunhoDeAgendamentoSchema,
  rascunhoDeTarefaSchema,
  type ServicoDaAgenda,
} from "./rascunho-por-audio";

const S = (id: string, name: string, location_kind: string | null, is_active = true): ServicoDaAgenda => ({ id, name, location_kind, is_active });

describe("rascunho por áudio", () => {
  it("agora no fuso da empresa, com o dia da semana", () => {
    // 2026-12-01T02:30Z = 30/11 23:30 em São Paulo (segunda)
    expect(agoraNoFuso(new Date("2026-12-01T02:30:00Z"), "America/Sao_Paulo")).toEqual({
      data: "2026-11-30",
      hora: "23:30",
      diaDaSemana: "segunda-feira",
    });
  });

  it("lê o JSON da resposta mesmo com texto em volta; campo torto vira null", () => {
    const r = lerRascunho(
      'Claro! {"titulo":"Ligar para o Junior","data":"2026-12-04","hora":"10:00","prioridade":"altíssima","detalhes":null} ok',
      rascunhoDeTarefaSchema,
    );
    expect(r).toMatchObject({ titulo: "Ligar para o Junior", data: "2026-12-04", hora: "10:00", prioridade: null });
  });

  it("resposta sem JSON vira rascunho vazio, não erro", () => {
    expect(lerRascunho("não entendi", rascunhoDeAgendamentoSchema)).toMatchObject({ titulo: "", data: null, modalidade: null });
    expect(lerRascunho('{"titulo":"x","hora":"25:00"}', rascunhoDeAgendamentoSchema).hora).toBeNull();
  });

  it("modalidade do serviço pelo tipo de local", () => {
    expect(modalidadeDoServico("in_person")).toBe("presencial");
    expect(modalidadeDoServico("google_meet")).toBe("online");
    expect(modalidadeDoServico("video_link")).toBe("online");
    expect(modalidadeDoServico(null)).toBeNull();
  });

  it("escolhe o serviço da modalidade dita; entre vários, pelo nome; inativo não conta", () => {
    const lista = [
      S("p", "Reunião presencial", "in_person"),
      S("o1", "Reunião online", "google_meet"),
      S("o2", "Diagnóstico online", "video_link"),
      S("x", "Online antigo", "google_meet", false),
    ];
    expect(escolherServico(lista, "presencial", null)?.id).toBe("p");
    expect(escolherServico(lista, "online", "diagnóstico")?.id).toBe("o2");
    expect(escolherServico(lista, "online", null)?.id).toBe("o1");
  });

  it("sem serviço da modalidade pedida: null (a tela avisa)", () => {
    expect(escolherServico([S("p", "Visita", "in_person")], "online", null)).toBeNull();
  });
});
