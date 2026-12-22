import type { Parte } from "../estrutura";

/** "Representante: Nome, CPF x" do contratante; "" quando não há representante (a linha some do PDF). */
export function linhaDoRepresentante(p: Parte | null | undefined): string {
  const nome = (p?.representante_nome ?? "").trim();
  const cpf = (p?.representante_cpf ?? "").trim();
  if (!nome && !cpf) return "";
  return `Representante: ${[nome, cpf ? `CPF ${cpf}` : ""].filter(Boolean).join(", ")}`;
}
