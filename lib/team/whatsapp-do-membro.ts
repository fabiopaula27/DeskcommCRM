/**
 * WhatsApp do membro digitado na Equipe › Atendimento -> E.164.
 *
 * Só `+` ou `00` na frente quer dizer "já tem DDI". Sem isso, o número é
 * tratado como brasileiro: "16 99999-0000" vira +5516999990000 (e não
 * +16999990000, que é válido no regex e é outro número). Vazio devolve "".
 * O que não couber em nenhum caso sai com `+` e o servidor recusa (422).
 */
export function whatsappDoMembroParaE164(bruto: string): string {
  const texto = bruto.trim();
  const digitos = texto.replace(/\D/g, "");
  if (digitos === "") return "";
  if (texto.startsWith("+")) return `+${digitos}`;
  if (digitos.startsWith("00")) return `+${digitos.slice(2)}`;
  const local = digitos.replace(/^0+/, "");
  if (local.length === 10 || local.length === 11) return `+55${local}`;
  if (local.startsWith("55") && (local.length === 12 || local.length === 13)) return `+${local}`;
  return `+${local}`;
}
