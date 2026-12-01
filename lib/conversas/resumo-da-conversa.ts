/** Resumo da conversa por período (Inbox): transcrição e instruções da IA. */
import { MARCADOR_NAO_LIDA } from "@/lib/messaging/media/derivable";
import { rotuloLocal } from "@/lib/tempo/agora";

export type MensagemDoResumo = {
  direction: string;
  body: string | null;
  media_derived_text: string | null;
  created_at: string;
};

export const INSTRUCOES_DO_RESUMO_DA_CONVERSA = `Você resume conversas de atendimento para a equipe de vendas, em português do Brasil.
Sem instrução da pessoa, escreva um resumo objetivo com: assunto, o que o cliente pediu/perguntou, o que foi combinado ou respondido, pendências e próximos passos.
Com instrução da pessoa, siga a instrução usando só o que está na conversa.
Não invente nada que não esteja nas mensagens. Use tópicos curtos. Pode usar **negrito** nos títulos.`;

/** "[01/12 14:03] Cliente: …" por linha; vazio quando não há texto. */
export function montarTranscricao(msgs: MensagemDoResumo[], fuso: string): string {
  return msgs
    .map((m) => {
      const derivado = (m.media_derived_text ?? "").trim();
      const texto = (m.body ?? "").trim() || (derivado && derivado !== MARCADOR_NAO_LIDA ? derivado : "");
      if (!texto) return null;
      const quem = m.direction === "inbound" ? "Cliente" : "Empresa";
      return `[${rotuloLocal(new Date(m.created_at), fuso)}] ${quem}: ${texto.slice(0, 1500)}`;
    })
    .filter((l): l is string => l !== null)
    .join("\n");
}
