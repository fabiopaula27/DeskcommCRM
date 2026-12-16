// Baixa a logo colada em Organização para dentro do PDF, com as mesmas guardas
// anti-SSRF do webhook de automação: quem busca a imagem é o servidor da VPS,
// e uma URL apontando para a rede interna seria uma porta para espiá-la.
// Qualquer falha devolve null — o PDF cai no quadro "SUA LOGO" e nunca quebra.
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { assertDestinoResolvidoSeguro } from "@/lib/automation/outbound-ip";

const TIPOS = new Set(["image/png", "image/jpeg", "image/jpg"]);
const MAX_BYTES = 2_000_000;
const TEMPO_MS = 5_000;

export interface DependenciasDaLogo {
  fetch?: typeof fetch;
  validarDestino?: (hostname: string) => Promise<void>;
}

export async function baixarLogoParaPdf(url: string | null | undefined, deps: DependenciasDaLogo = {}): Promise<string | null> {
  const alvo = (url ?? "").trim();
  if (alvo.length === 0) return null;
  try {
    const u = new URL(alvo);
    if (u.protocol !== "https:") return null;
    assertSafeOutboundUrl(alvo);
    await (deps.validarDestino ?? assertDestinoResolvidoSeguro)(u.hostname);
    const resp = await (deps.fetch ?? fetch)(alvo, { redirect: "error", signal: AbortSignal.timeout(TEMPO_MS) });
    if (!resp.ok) return null;
    const tipo = (resp.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!TIPOS.has(tipo)) return null;
    const declarado = Number(resp.headers.get("content-length") ?? "0");
    if (declarado > MAX_BYTES) return null;
    const bytes = await lerAteOLimite(resp);
    if (!bytes || bytes.byteLength === 0) return null;
    return `data:${tipo === "image/jpg" ? "image/jpeg" : tipo};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

// Lê o corpo em pedaços e desiste ao passar do limite: um servidor que manda
// bytes sem parar não consegue encher a memória do processo.
async function lerAteOLimite(resp: Response): Promise<Buffer | null> {
  if (!resp.body) return null;
  const leitor = resp.body.getReader();
  const pedacos: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await leitor.cancel().catch(() => {});
      return null;
    }
    pedacos.push(value);
  }
  return Buffer.concat(pedacos);
}
