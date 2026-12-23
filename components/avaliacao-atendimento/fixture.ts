import type { AvaliacaoDoAtendimento } from "@/lib/avaliacao-atendimento/consulta";

export function avaliacaoDeTeste(extra: Partial<AvaliacaoDoAtendimento> = {}): AvaliacaoDoAtendimento {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    system_agent_id: "22222222-2222-4222-8222-222222222222",
    conversation_id: "33333333-3333-4333-8333-333333333333",
    lead_id: null,
    contact_id: null,
    user_id: "u1",
    user_nome: "Ana",
    contato_nome: "Carlos",
    tipo_atendimento: null,
    perfis: ["atendimento"],
    nota_geral: 72,
    classificacao: "bom",
    notas: { por_perfil: { atendimento: { comunicacao: 8, resolucao: 5 } }, nota_por_perfil: { atendimento: 72 } },
    pontos_positivos: ["Cordial"],
    pontos_negativos: ["Demorou"],
    evidencias: [{ mensagem_id: "m1", trecho: "Já vejo isso", criterio: "agilidade", natureza: "negativa" }],
    falhas: [{ tipo: "demora", descricao: "Cliente esperou 40 min" }],
    recomendacoes: ["Responder em até 5 min"],
    tempos: { primeira_resposta_s: 120, media_resposta_s: 300, maior_espera_s: 2400, mensagens_cliente: 5, mensagens_equipe: 4 },
    confianca: 0.85,
    status: "concluida",
    ultima_mensagem_em: null,
    modelo: null,
    created_at: "2026-12-20T10:00:00.000Z",
    ...extra,
  };
}
