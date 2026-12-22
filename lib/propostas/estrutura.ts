import { z } from "zod";

/**
 * Regra pura da estrutura da proposta: parcelas, seções livres, dados do
 * contrato e catálogos (formas de pagamento, seções-padrão, visuais).
 * Sem I/O. Os leitores são tolerantes: jsonb vindo do banco pode ter lixo, e
 * a linha ruim é descartada em vez de lançar.
 */

export const MAX_PARCELAS = 60;
export const MAX_SECOES = 40;
export const MAX_TEXTO_SECAO = 20000;
export const MAX_TITULO_SECAO = 120;

export type FormaDePagamento = "boleto" | "pix" | "cartao" | "transferencia" | "dinheiro" | "outro";

export const FORMAS_DE_PAGAMENTO: ReadonlyArray<{ valor: FormaDePagamento; rotulo: string }> = [
  { valor: "boleto", rotulo: "Boleto Bancário" },
  { valor: "pix", rotulo: "Pix" },
  { valor: "cartao", rotulo: "Cartão" },
  { valor: "transferencia", rotulo: "Transferência" },
  { valor: "dinheiro", rotulo: "Dinheiro" },
  { valor: "outro", rotulo: "Outro" },
];

export type TipoDocumento = "proposta" | "contrato";
export type VisualSlug = "padrao" | "executivo" | "minimalista" | "noturna";

export const VISUAIS: ReadonlyArray<{ slug: VisualSlug; nome: string }> = [
  { slug: "padrao", nome: "Padrão (atual)" },
  { slug: "executivo", nome: "Executivo" },
  { slug: "minimalista", nome: "Minimalista" },
  { slug: "noturna", nome: "Noturna" },
];

export const SECOES_PADRAO: ReadonlyArray<{ id: string; titulo: string; textoPadrao?: string }> = [
  { id: "resumo", titulo: "Resumo da proposta" },
  { id: "contexto", titulo: "Contexto" },
  { id: "objetivos", titulo: "Objetivos" },
  { id: "solucao", titulo: "Solução" },
  { id: "escopo_funcional", titulo: "Escopo funcional" },
  { id: "escopo_tecnico", titulo: "Escopo técnico" },
  { id: "premissas", titulo: "Premissas" },
  { id: "limitacoes", titulo: "Limitações" },
  { id: "testes", titulo: "Testes" },
  { id: "etapas", titulo: "Etapas do projeto" },
  { id: "prazo", titulo: "Prazo" },
  { id: "investimento", titulo: "Investimento" },
  { id: "incluido", titulo: "O que está incluído" },
  { id: "nao_incluido", titulo: "O que não está incluído" },
  { id: "responsabilidades", titulo: "Responsabilidades do cliente" },
  { id: "garantia", titulo: "Garantia e suporte" },
  { id: "condicoes_comerciais", titulo: "Condições comerciais" },
  {
    id: "aprovacao",
    titulo: "Aprovação",
    textoPadrao:
      "Ao aprovar esta proposta, o cliente declara concordância com escopo, investimento e condições. Cliente: {{client.name}} | Empresa: {{client.company}} | Data: {{approval.date}} | Assinatura: ____________________",
  },
  { id: "observacoes", titulo: "OBSERVAÇÕES" },
];

export interface Parcela {
  vencimento: string;
  valor_cents: number;
  forma: FormaDePagamento;
  observacao: string | null;
}
export interface SecaoLivre {
  id: string;
  titulo: string;
  texto: string;
}
export interface Parte {
  nome: string;
  documento: string;
  endereco: string;
  cidade_uf: string;
  cep: string;
  telefone: string;
  email: string;
  representante_nome: string;
  representante_cpf: string;
  /** Só usado no contratado. */
  nome_fantasia: string;
}
export interface DadosDoContrato {
  contratante: Parte;
  contratado: Parte;
  inicio: string | null;
  termino: string | null;
}

// --- datas (aritmética de calendário, sem fuso) ---

function diasNoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate(); // mes 1..12
}

function dataValida(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= diasNoMes(ano, mes);
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function somarMeses(iso: string, meses: number): string {
  const [a, m, d] = iso.split("-").map(Number) as [number, number, number];
  const idx = a * 12 + (m - 1) + meses;
  const ano = Math.floor(idx / 12);
  const mes = (idx % 12) + 1;
  return `${pad(ano, 4)}-${pad(mes)}-${pad(Math.min(d, diasNoMes(ano, mes)))}`;
}

// --- schemas ---

const dataSchema = z.string().refine(dataValida, "data inválida");
const formaSchema = z.enum(["boleto", "pix", "cartao", "transferencia", "dinheiro", "outro"]);

export const parcelaSchema = z.object({
  vencimento: dataSchema,
  valor_cents: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  forma: formaSchema,
  observacao: z
    .string()
    .max(500)
    .nullish()
    .transform((v) => v ?? null),
});

export const secaoLivreSchema = z.object({
  id: z.string().min(1).max(100),
  titulo: z.string().max(MAX_TITULO_SECAO),
  texto: z.string().max(MAX_TEXTO_SECAO),
});

const campo = (max: number) => z.string().max(max).default("");
const parteSchema = z.object({
  nome: campo(200),
  documento: campo(40),
  endereco: campo(300),
  cidade_uf: campo(120),
  cep: campo(20),
  telefone: campo(40),
  email: campo(200),
  representante_nome: campo(200),
  representante_cpf: campo(20),
  nome_fantasia: campo(200),
});

export const dadosDoContratoSchema = z.object({
  contratante: parteSchema.default(() => parteVazia()),
  contratado: parteSchema.default(() => parteVazia()),
  inicio: dataSchema.nullish().transform((v) => v ?? null),
  termino: dataSchema.nullish().transform((v) => v ?? null),
});

// --- parcelas ---

export function gerarParcelas(a: {
  totalCents: number;
  quantidade: number;
  primeiroVencimento: string;
  forma: FormaDePagamento;
  observacao: string | null;
}): Parcela[] {
  if (!Number.isInteger(a.quantidade) || a.quantidade < 1 || a.quantidade > MAX_PARCELAS) {
    throw new RangeError(`quantidade deve estar entre 1 e ${MAX_PARCELAS}`);
  }
  if (!Number.isInteger(a.totalCents) || a.totalCents < 0) {
    throw new RangeError("totalCents deve ser inteiro não negativo");
  }
  if (!dataValida(a.primeiroVencimento)) throw new RangeError("primeiroVencimento inválido");
  const base = Math.floor(a.totalCents / a.quantidade);
  const resto = a.totalCents - base * a.quantidade;
  return Array.from({ length: a.quantidade }, (_, i) => ({
    vencimento: somarMeses(a.primeiroVencimento, i),
    valor_cents: i === 0 ? base + resto : base,
    forma: a.forma,
    observacao: a.observacao,
  }));
}

export function somaDasParcelas(p: Parcela[]): number {
  return p.reduce((s, x) => s + x.valor_cents, 0);
}

// --- leitores tolerantes ---

export function lerParcelas(v: unknown): Parcela[] {
  if (!Array.isArray(v)) return [];
  const saida: Parcela[] = [];
  for (const item of v) {
    const r = parcelaSchema.safeParse(item);
    if (r.success) saida.push(r.data);
    if (saida.length >= MAX_PARCELAS) break;
  }
  return saida;
}

export function lerSecoesLivres(v: unknown): SecaoLivre[] | null {
  if (!Array.isArray(v)) return null;
  const saida: SecaoLivre[] = [];
  for (const item of v) {
    if (item === null || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.titulo !== "string") continue;
    const r = secaoLivreSchema.safeParse({ id: o.id, titulo: o.titulo, texto: typeof o.texto === "string" ? o.texto : "" });
    if (r.success) saida.push(r.data);
    if (saida.length >= MAX_SECOES) break;
  }
  return saida;
}

export function lerContrato(v: unknown): DadosDoContrato | null {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const parte = (x: unknown) => {
    const r = parteSchema.safeParse(x !== null && typeof x === "object" ? x : {});
    return r.success ? r.data : parteVazia();
  };
  const data = (x: unknown) => (typeof x === "string" && dataValida(x) ? x : null);
  return {
    contratante: parte(o.contratante),
    contratado: parte(o.contratado),
    inicio: data(o.inicio),
    termino: data(o.termino),
  };
}

// Slugs de visuais aposentados: a proposta antiga abre no Executivo, sem erro.
const VISUAIS_LEGADOS: ReadonlySet<unknown> = new Set(["classico", "moderno", "corporativo", "elegante", "contrato_verde"]);

export function lerVisual(v: unknown): VisualSlug {
  if (VISUAIS_LEGADOS.has(v)) return "executivo";
  const achado = VISUAIS.find((x) => x.slug === v);
  return achado ? achado.slug : "padrao";
}

export function lerTipoDocumento(v: unknown): TipoDocumento {
  return v === "contrato" ? "contrato" : "proposta";
}

export function parteVazia(): Parte {
  return { nome: "", documento: "", endereco: "", cidade_uf: "", cep: "", telefone: "", email: "", representante_nome: "", representante_cpf: "", nome_fantasia: "" };
}
