/** Formas das respostas de /api/v1/reports/atendimento-v2/* e os filtros da tela. */
export type Canal = "whatsapp" | "whatsapp_oficial" | "instagram" | "facebook";
export const CANAIS: readonly Canal[] = ["whatsapp", "whatsapp_oficial", "instagram", "facebook"];

/** Filtros aplicados: é isto que as abas buscam e que o chat (Task 6) envia. */
export type FiltrosAtendimento = {
  from: string;
  to: string;
  canal?: Canal;
  user_id?: string;
  setor_id?: string;
};

export type Opcao = { id: string; nome: string };

export type VisaoGeral = {
  conversas_unicas: number;
  recebidas: number;
  concluidas: number;
  pendentes_agora: number;
  taxa_conclusao: number | null;
  transferencias: number;
  taxa_transferencia: number | null;
  primeira_resposta_media_s: number | null;
  primeira_resposta_mediana_s: number | null;
  por_dia: { dia: string; recebidas: number; concluidas: number }[];
  por_canal: { canal: string; recebidas: number }[];
  por_hora: { hora: number; recebidas: number }[];
  /** 9137: ausentes num banco só com a 9136. */
  respostas_celular?: number;
  avaliacao?: Avaliacao;
};

export type Avaliacao = { nota_media: number | null; estrelas: number | null; avaliadas: number };

export type RespostaVisaoGeral = {
  atual: VisaoGeral;
  anterior: VisaoGeral | null;
  /** Ausente em resposta antiga: tratado como false. */
  agente_atendimento_ativo?: boolean;
};

export type LinhaAtendente = {
  /** null na linha do celular (`origem = 'celular'`). */
  user_id: string | null;
  origem?: "equipe" | "celular";
  estrelas?: number | null;
  nome: string | null;
  recebidos: number;
  assumidos: number;
  participacoes: number;
  concluidos: number;
  pendentes: number;
  transferencias_feitas: number;
  transferencias_recebidas: number;
  mensagens_humanas: number;
  primeira_resposta_media_s: number | null;
  primeira_resposta_mediana_s: number | null;
  nota_media_avaliacao: number | null;
};

export type LinhaCanal = {
  canal: string;
  conversas_unicas: number;
  recebidas: number;
  concluidas: number;
  pendentes_agora: number;
  primeira_resposta_media_s: number | null;
  primeira_resposta_mediana_s: number | null;
};

export type RespostaV2<T> = {
  data: T | null;
  meta: { periodo?: { from: string; to: string }; fuso?: string; atualizado_em?: string; indisponivel?: boolean };
};
