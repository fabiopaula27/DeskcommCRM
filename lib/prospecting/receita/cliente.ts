import { z } from "zod";
import { ProspectingError } from "../provider";
import { filtrosParaQuery, type FiltrosReceita } from "./filtros";

export type ReceitaErroTipo = "auth" | "forbidden" | "rate_limit" | "unavailable" | "invalid" | "not_found";

/** Vale para a campanha inteira (mesma chave, mesma API), exceto `not_found`, que é de UMA empresa. */
export class ReceitaApiError extends ProspectingError {
  constructor(
    message: string,
    public kind: ReceitaErroTipo,
    status = 422,
    public retryAfterMs?: number,
    escopo: "campanha" | "candidato" = "campanha",
  ) {
    super(message, status, escopo);
    this.name = "ReceitaApiError";
  }
}

const TIMEOUT_MS = 15_000;
/** count(*) de filtro largo é lento (a API dá 30s ao banco). */
const TIMEOUT_CONTAGEM_MS = 35_000;
const RETRY_PADRAO_MS = 60_000;
const RETRY_MAXIMO_MS = 15 * 60_000;

const empresaSchema = z.object({
  cnpj: z.string(),
  razao_social: z.string().nullable().optional(),
  nome_fantasia: z.string().nullable().optional(),
  situacao: z.number().nullable().optional(),
  matriz_filial: z.number().nullable().optional(),
  porte: z.number().nullable().optional(),
  mei: z.boolean().nullable().optional(),
  simples: z.boolean().nullable().optional(),
  cnae_principal: z.number().nullable().optional(),
  uf: z.string().nullable().optional(),
  municipio: z.number().nullable().optional(),
  email: z.string().nullable().optional(),
  telefone: z.string().nullable().optional(),
  data_abertura: z.string().nullable().optional(),
});
export type EmpresaReceita = z.infer<typeof empresaSchema>;

const socioApiSchema = z.object({
  nome: z.string().nullable().optional(),
  qualificacao: z.number().nullable().optional(),
  qualificacao_desc: z.string().nullable().optional(),
});
export type SocioReceita = { nome: string; qualificacao: number; qualificacao_descricao?: string };

const paginaSchema = z.object({
  dados: z.array(empresaSchema),
  proximo_cursor: z.string().nullable().optional(),
  total: z.number().optional(),
  // Saldo da conta na API. Valor estranho vira ausente: nunca derruba a consulta.
  creditos_restantes: z.number().optional().catch(undefined),
});
const municipiosSchema = z.object({
  dados: z.array(z.object({ codigo: z.number(), nome: z.string(), uf: z.string() })),
});
export type MunicipioReceita = z.infer<typeof municipiosSchema>["dados"][number];
const cnaesSchema = z.object({ dados: z.array(z.object({ codigo: z.number(), descricao: z.string() })) });
export type CnaeReceita = z.infer<typeof cnaesSchema>["dados"][number];

const contagemSchema = z.object({ total: z.number().int().nonnegative() });

const detalheSchema = empresaSchema.extend({ socios: z.array(socioApiSchema).default([]) });

function validarBaseUrl(bruta: string): string {
  let u: URL;
  try {
    u = new URL(bruta);
  } catch {
    throw new ReceitaApiError("O endereço da API da Receita é inválido.", "invalid");
  }
  // Metadados de nuvem e link-local nunca são a API da Receita. Outros hosts
  // privados seguem permitidos: quem se hospeda sozinho pode rodá-la no mesmo servidor.
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "metadata.google.internal" ||
    /^169\.254\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^fe[89ab][0-9a-f]:/.test(host)
  ) {
    throw new ReceitaApiError("O endereço da API da Receita não é permitido.", "invalid");
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  const ok =
    u.protocol === "https:" ||
    (u.protocol === "http:" && local && process.env.NODE_ENV !== "production");
  if (!ok) {
    throw new ReceitaApiError("O endereço da API da Receita precisa usar https.", "invalid");
  }
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

export function criarClienteReceita(cfg: { baseUrl: string; apiKey: string; fetchImpl?: typeof fetch }) {
  const base = validarBaseUrl(cfg.baseUrl);
  const doFetch = cfg.fetchImpl ?? fetch;

  async function pedir<T>(caminho: string, schema: z.ZodType<T>, timeoutMs = TIMEOUT_MS): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${base}${caminho}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${cfg.apiKey}`, Accept: "application/json" },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ReceitaApiError("A API da Receita não respondeu. Tente de novo em instantes.", "unavailable", 503);
    }
    if (res.status === 401) throw new ReceitaApiError("A chave da API da Receita foi recusada.", "auth", 401);
    if (res.status === 403) throw new ReceitaApiError("Esta chave não tem acesso a essa consulta.", "forbidden", 403);
    if (res.status === 404) {
      throw new ReceitaApiError("Empresa não encontrada na base da Receita.", "not_found", 404, undefined, "candidato");
    }
    if (res.status === 429) {
      const cru = res.headers.get("Retry-After");
      const seg = cru ? Number(cru) : NaN;
      throw new ReceitaApiError(
        "Limite de consultas da API da Receita atingido.",
        "rate_limit",
        429,
        Number.isFinite(seg) && seg > 0 ? Math.min(seg * 1000, RETRY_MAXIMO_MS) : RETRY_PADRAO_MS,
      );
    }
    if (res.status >= 500) throw new ReceitaApiError("A API da Receita está indisponível.", "unavailable", 503);
    if (!res.ok) throw new ReceitaApiError("A API da Receita recusou a consulta.", "invalid", 422);
    let corpo: unknown;
    try {
      corpo = await res.json();
    } catch {
      throw new ReceitaApiError("Resposta inesperada da API da Receita.", "invalid");
    }
    const r = schema.safeParse(corpo);
    if (!r.success) throw new ReceitaApiError("Resposta inesperada da API da Receita.", "invalid");
    return r.data;
  }

  return {
    async listarEmpresas(f: FiltrosReceita, cursor?: string | null, limite = 100) {
      const q = filtrosParaQuery(f);
      const lim = Number.isFinite(limite) ? Math.min(500, Math.max(1, Math.trunc(limite))) : 100;
      q.set("limite", String(lim));
      if (cursor) q.set("cursor", cursor);
      const p = await pedir(`/v1/empresas?${q.toString()}`, paginaSchema);
      return {
        empresas: p.dados,
        proximo: p.proximo_cursor ?? null,
        total: p.total,
        creditosRestantes: p.creditos_restantes,
      };
    },
    async detalharEmpresa(cnpj: string) {
      const limpo = cnpj.replace(/\D/g, "");
      if (limpo.length !== 14) throw new ReceitaApiError("CNPJ inválido: são necessários 14 dígitos.", "invalid");
      const d = await pedir(`/v1/empresas/${encodeURIComponent(limpo)}`, detalheSchema);
      const { socios, ...empresa } = d;
      return {
        ...empresa,
        socios: socios.map((s): SocioReceita => ({
          nome: s.nome ?? "",
          qualificacao: s.qualificacao ?? 0,
          ...(s.qualificacao_desc ? { qualificacao_descricao: s.qualificacao_desc } : {}),
        })),
      };
    },
    /** Municípios (códigos da própria Receita, não IBGE) das UFs pedidas. */
    async listarMunicipios(ufs: string[]): Promise<MunicipioReceita[]> {
      const limpas = [...new Set(ufs.map((u) => u.trim().toUpperCase()).filter((u) => /^[A-Z]{2}$/.test(u)))];
      if (limpas.length === 0) throw new ReceitaApiError("Escolha ao menos um estado (UF).", "invalid");
      const q = new URLSearchParams({ uf: limpas.join(",") });
      return (await pedir(`/v1/municipios?${q.toString()}`, municipiosSchema)).dados;
    },
    /** CNAEs pela descrição (ou código); a API devolve no máximo 50. */
    async buscarCnaes(texto: string): Promise<CnaeReceita[]> {
      const q = new URLSearchParams({ q: texto.trim().slice(0, 100) });
      return (await pedir(`/v1/cnaes?${q.toString()}`, cnaesSchema)).dados;
    },
    /**
     * Quantas empresas os filtros alcançam (`GET /v1/empresas/contagem`), sem consumir créditos.
     * Usa o MESMO `filtrosParaQuery` da listagem; filtro que a API não conhece é ignorado por ela,
     * então o número é APROXIMADO (≈). API antiga sem a rota responde 404 → `ReceitaApiError`.
     */
    async contarEmpresas(f: FiltrosReceita): Promise<number> {
      const q = filtrosParaQuery(f);
      const qs = q.toString();
      return (await pedir(`/v1/empresas/contagem${qs ? `?${qs}` : ""}`, contagemSchema, TIMEOUT_CONTAGEM_MS)).total;
    },
    /** Sonda barata: uma página de 1 empresa com os filtros padrão. */
    async testar(): Promise<{ creditosRestantes?: number }> {
      const p = await pedir("/v1/empresas?limite=1", paginaSchema);
      return { creditosRestantes: p.creditos_restantes };
    },
  };
}
