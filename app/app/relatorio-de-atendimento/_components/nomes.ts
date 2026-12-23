/** Rótulo de cada canal. Mapa fixo: o t() recebe sempre um literal. */
export function rotuloDoCanal(canal: string, t: (s: string) => string): string {
  switch (canal) {
    case "whatsapp":
      return t("WhatsApp");
    case "whatsapp_oficial":
      return t("WhatsApp API oficial");
    case "instagram":
      return t("Instagram");
    case "facebook":
      return t("Messenger");
    default:
      return canal;
  }
}
