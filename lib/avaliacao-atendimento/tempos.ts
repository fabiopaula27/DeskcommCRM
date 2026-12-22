/** Tempos de resposta e quem atendeu, a partir das mensagens da conversa (puro). */

export type MensagemAvaliada = {
  id: string;
  autor: "cliente" | "equipe" | "ia";
  user_id: string | null;
  criado_em: string;
};

export type Tempos = {
  primeira_resposta_s: number | null;
  media_resposta_s: number | null;
  maior_espera_s: number | null;
  mensagens_cliente: number;
  mensagens_equipe: number;
};

function ordenar(msgs: MensagemAvaliada[]): MensagemAvaliada[] {
  return msgs
    .filter((m) => Number.isFinite(Date.parse(m.criado_em)))
    .sort((a, b) => Date.parse(a.criado_em) - Date.parse(b.criado_em));
}

/** Espera = do 1º cliente após uma resposta até a próxima resposta da equipe/IA. */
export function calcularTempos(msgs: MensagemAvaliada[]): Tempos {
  const esperas: number[] = [];
  let inicio: number | null = null;
  let mensagens_cliente = 0;
  let mensagens_equipe = 0;
  for (const m of ordenar(msgs)) {
    const t = Date.parse(m.criado_em);
    if (m.autor === "cliente") {
      mensagens_cliente++;
      if (inicio === null) inicio = t;
    } else {
      if (m.autor === "equipe") mensagens_equipe++;
      if (inicio !== null) {
        esperas.push(Math.round((t - inicio) / 1000));
        inicio = null;
      }
    }
  }
  const n = esperas.length;
  return {
    primeira_resposta_s: esperas[0] ?? null,
    media_resposta_s: n ? Math.round(esperas.reduce((a, b) => a + b, 0) / n) : null,
    maior_espera_s: n ? Math.max(...esperas) : null,
    mensagens_cliente,
    mensagens_equipe,
  };
}

/** user_id com mais mensagens `equipe`; empate → o mais recente. */
export function funcionarioAvaliado(msgs: MensagemAvaliada[]): string | null {
  const conta = new Map<string, { n: number; ultimo: number }>();
  for (const m of ordenar(msgs)) {
    if (m.autor !== "equipe" || !m.user_id) continue;
    const atual = conta.get(m.user_id);
    conta.set(m.user_id, { n: (atual?.n ?? 0) + 1, ultimo: Date.parse(m.criado_em) });
  }
  let melhor: string | null = null;
  let dados: { n: number; ultimo: number } | null = null;
  for (const [id, d] of conta) {
    if (!dados || d.n > dados.n || (d.n === dados.n && d.ultimo >= dados.ultimo)) {
      melhor = id;
      dados = d;
    }
  }
  return melhor;
}

export function temEquipeECliente(msgs: MensagemAvaliada[]): boolean {
  return msgs.some((m) => m.autor === "equipe") && msgs.some((m) => m.autor === "cliente");
}
