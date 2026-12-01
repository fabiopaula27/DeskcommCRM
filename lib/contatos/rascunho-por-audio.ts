/**
 * Áudio → rascunho de TAREFA ou de AGENDAMENTO para a ficha do contato.
 * PURO: o prompt, a leitura da resposta da IA e a escolha do serviço da agenda.
 * Nada aqui salva: o rascunho só preenche o formulário, e a pessoa confere.
 */
import { z } from "zod";

export type TipoDeRascunho = "tarefa" | "agendamento";
export type Modalidade = "presencial" | "online";

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Ausente, nulo ou inválido → `null`: campo que a IA não entendeu fica vazio no formulário. */
const opcional = <T extends z.ZodTypeAny>(s: T) =>
  s.nullish().transform((v: z.infer<T> | null | undefined) => v ?? null).catch(null);
const data = opcional(z.string().regex(DATA));
const hora = opcional(z.string().regex(HORA));

export const rascunhoDeTarefaSchema = z.object({
  titulo: z.string().trim().min(1).max(200).catch(""),
  detalhes: opcional(z.string().trim().max(2000)),
  data,
  hora,
  prioridade: opcional(z.enum(["low", "medium", "high", "urgent"])),
});

export const rascunhoDeAgendamentoSchema = z.object({
  titulo: z.string().trim().min(1).max(200).catch(""),
  data,
  hora,
  modalidade: opcional(z.enum(["presencial", "online"])),
  servicoDito: opcional(z.string().trim().max(120)),
  duracaoMin: opcional(z.number().int().min(5).max(600)),
  observacao: opcional(z.string().trim().max(2000)),
});

export type RascunhoDeTarefa = z.infer<typeof rascunhoDeTarefaSchema>;
export type RascunhoDeAgendamento = z.infer<typeof rascunhoDeAgendamentoSchema>;

/** "Agora" no fuso da empresa, para a IA resolver "amanhã", "sexta", "às 15h". */
export function agoraNoFuso(agora: Date, fuso: string): { data: string; hora: string; diaDaSemana: string } {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "long",
  }).formatToParts(agora);
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? "";
  const dias: Record<string, string> = {
    Monday: "segunda-feira",
    Tuesday: "terça-feira",
    Wednesday: "quarta-feira",
    Thursday: "quinta-feira",
    Friday: "sexta-feira",
    Saturday: "sábado",
    Sunday: "domingo",
  };
  return { data: `${p("year")}-${p("month")}-${p("day")}`, hora: `${p("hour")}:${p("minute")}`, diaDaSemana: dias[p("weekday")] ?? p("weekday") };
}

export function instrucoesDoRascunho(tipo: TipoDeRascunho, agora: { data: string; hora: string; diaDaSemana: string }): string {
  const base = `Você transforma o que um vendedor DITOU em um rascunho de ${tipo === "tarefa" ? "tarefa" : "agendamento com o cliente"}.
Hoje é ${agora.diaDaSemana}, ${agora.data}, ${agora.hora} (horário da empresa). Resolva datas relativas ("amanhã", "sexta", "semana que vem") a partir de hoje.
Responda SOMENTE com um objeto JSON, sem texto antes ou depois. Campo que não foi dito: null. Não invente.`;
  if (tipo === "tarefa") {
    return `${base}
Formato: {"titulo": "o que precisa ser feito, curto, no infinitivo", "detalhes": string|null, "data": "AAAA-MM-DD"|null, "hora": "HH:MM"|null, "prioridade": "low"|"medium"|"high"|"urgent"|null}`;
  }
  return `${base}
"modalidade": "presencial" se for no local/pessoalmente; "online" se for por vídeo, Meet, Zoom, chamada, WhatsApp ou telefone.
"servicoDito": o nome do serviço/tipo de atendimento, se a pessoa falou um.
Formato: {"titulo": string, "data": "AAAA-MM-DD"|null, "hora": "HH:MM"|null, "modalidade": "presencial"|"online"|null, "servicoDito": string|null, "duracaoMin": number|null, "observacao": string|null}`;
}

/** O primeiro objeto JSON da resposta, validado. Resposta ilegível = rascunho vazio. */
export function lerRascunho<T extends z.ZodTypeAny>(texto: string, schema: T): z.infer<T> {
  const inicio = texto.indexOf("{");
  const fim = texto.lastIndexOf("}");
  let bruto: unknown = {};
  if (inicio !== -1 && fim > inicio) {
    try {
      bruto = JSON.parse(texto.slice(inicio, fim + 1));
    } catch {
      bruto = {};
    }
  }
  const r = schema.safeParse(bruto);
  return r.success ? r.data : schema.parse({});
}

export type ServicoDaAgenda = { id: string; name: string; location_kind: string | null; is_active: boolean };

export function modalidadeDoServico(kind: string | null): Modalidade | null {
  if (kind === "in_person") return "presencial";
  if (kind === "video_link" || kind === "google_meet" || kind === "whatsapp" || kind === "phone") return "online";
  return null;
}

const normal = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * O serviço que combina com o que foi dito: da modalidade pedida, e entre
 * vários, o de nome mais parecido. Sem nenhum da modalidade: null (a tela avisa).
 */
export function escolherServico(
  servicos: ServicoDaAgenda[],
  modalidade: Modalidade | null,
  nomeDito: string | null,
): ServicoDaAgenda | null {
  const ativos = servicos.filter((s) => s.is_active);
  const candidatos = modalidade ? ativos.filter((s) => modalidadeDoServico(s.location_kind) === modalidade) : ativos;
  if (candidatos.length === 0) return null;
  if (candidatos.length === 1) return candidatos[0]!;
  if (nomeDito) {
    const palavras = normal(nomeDito).split(/\s+/).filter((p) => p.length > 2);
    let melhor: ServicoDaAgenda | null = null;
    let pontos = 0;
    for (const s of candidatos) {
      const nome = normal(s.name);
      const n = palavras.filter((p) => nome.includes(p)).length;
      if (n > pontos) {
        pontos = n;
        melhor = s;
      }
    }
    if (melhor) return melhor;
  }
  return modalidade ? candidatos[0]! : null;
}
