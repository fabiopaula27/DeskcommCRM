/** Abas do PDF do Relatório de atendimento, na ordem de exibição. */
export const ABAS_DO_PDF_ATENDIMENTO = ["visao_geral", "atendentes", "canais", "sugestoes"] as const;

export type AbaDoPdfAtendimento = (typeof ABAS_DO_PDF_ATENDIMENTO)[number];

export const ROTULO_DA_ABA_ATENDIMENTO: Record<AbaDoPdfAtendimento, string> = {
  visao_geral: "Visão geral",
  atendentes: "Atendentes",
  canais: "Canais",
  sugestoes: "Sugestões de melhoria",
};

/** `null` ou `todas` quer dizer todas; vazio, desconhecida ou `todas` combinada é erro. */
export function lerAbasDoAtendimento(
  valor: string | null,
): { ok: true; abas: AbaDoPdfAtendimento[] } | { ok: false; mensagem: string } {
  if (valor === null || valor === "todas") return { ok: true, abas: [...ABAS_DO_PDF_ATENDIMENTO] };
  const chaves = valor
    .split(",")
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  if (chaves.length === 0) return { ok: false, mensagem: "Escolha ao menos uma aba." };
  if (chaves.includes("todas")) return { ok: false, mensagem: "'todas' não pode ser combinada com outras abas." };
  const validas = new Set<string>(ABAS_DO_PDF_ATENDIMENTO);
  const invalida = chaves.find((c) => !validas.has(c));
  if (invalida !== undefined) return { ok: false, mensagem: `Aba desconhecida: ${invalida}.` };
  const pedidas = new Set(chaves);
  return { ok: true, abas: ABAS_DO_PDF_ATENDIMENTO.filter((a) => pedidas.has(a)) };
}

/** `de` e `ate` são dias `YYYY-MM-DD` no fuso da organização. */
export function nomeDoArquivoDoAtendimento(de: string, ate: string): string {
  return `Relatorio-de-atendimento-${de}-a-${ate}.pdf`;
}
