"use client";

/**
 * Campo de imagem com envio imediato — a logo da empresa (Organização) e a foto
 * do perfil. Mesma UX do `CampoDeLogo` da marca: escolher o arquivo já sobe,
 * a prévia passa a mostrar a URL que a ROTA devolveu (não depende do
 * `router.refresh()`, que nesta base pode ser abortado pelo prefetch), e uma
 * recusa mostra a mensagem da API sem trocar a prévia.
 *
 * O upload não faz parte do "Salvar" do formulário: a rota grava sozinha, e os
 * formulários deixaram de mandar `logo_url`/`avatar_url` — senão o Salvar
 * sobrescreveria a imagem nova com o valor carregado na tela.
 *
 * O arquivo passa por `ajustarLogo` antes de subir: ele recorta margem
 * transparente e reduz a largura até caber em 512 KB, o que serve igualmente a
 * uma foto. Quem aplica o teto de verdade continua sendo o servidor.
 */

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { ajustarLogo } from "@/lib/branding/ajuste-de-logo";
import { lonaDoNavegador } from "@/lib/branding/lona-do-navegador";

const RAZAO_DO_TETO = "A imagem precisa ter até 512 KB.";

interface Props {
  readonly rotulo: string;
  readonly rota: string;
  readonly urlAtual: string | null;
  readonly forma?: "quadrada" | "redonda";
  readonly ajuda?: string;
}

export function CampoDeImagem({ rotulo, rota, urlAtual, forma = "quadrada", ajuda }: Props) {
  const t = useT();
  const router = useRouter();
  const id = useId();
  const entrada = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(urlAtual);
  const [enviando, setEnviando] = useState(false);
  const [, startTransition] = useTransition();

  async function razaoDaFalha(resposta: Response): Promise<string> {
    const corpo = (await resposta.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    return corpo?.error?.message ?? t("Não consegui salvar a imagem agora.");
  }

  async function urlDaResposta(resposta: Response): Promise<string | null | undefined> {
    const corpo = (await resposta.json().catch(() => null)) as {
      data?: { url?: string | null };
    } | null;
    return corpo?.data?.url;
  }

  async function enviar(escolhido: File) {
    setEnviando(true);
    try {
      const { arquivo, recusar } = await ajustarLogo(escolhido, lonaDoNavegador);
      if (recusar) {
        toast.error(t(RAZAO_DO_TETO));
        return;
      }
      const corpo = new FormData();
      corpo.set("arquivo", arquivo);
      const resposta = await fetch(rota, { method: "POST", body: corpo });
      if (!resposta.ok) {
        toast.error(await razaoDaFalha(resposta));
        return;
      }
      const gravada = await urlDaResposta(resposta);
      if (gravada !== undefined) setUrl(gravada);
      toast.success(t("Imagem salva"));
      startTransition(() => router.refresh());
    } catch {
      // Rede caiu ou a imagem não decodificou: a prévia anterior fica.
      toast.error(t("Não consegui salvar a imagem agora."));
    } finally {
      setEnviando(false);
      if (entrada.current) entrada.current.value = "";
    }
  }

  async function remover() {
    setEnviando(true);
    try {
      const resposta = await fetch(rota, { method: "DELETE" });
      if (!resposta.ok) {
        toast.error(await razaoDaFalha(resposta));
        return;
      }
      setUrl(null);
      toast.success(t("Imagem removida"));
      startTransition(() => router.refresh());
    } catch {
      toast.error(t("Não consegui remover a imagem agora."));
    } finally {
      setEnviando(false);
    }
  }

  const arredondamento = forma === "redonda" ? "rounded-full" : "rounded-sm";

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{rotulo}</Label>
      <div className="flex flex-wrap items-center gap-3">
        <div
          className={`flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden border border-border bg-surface-elevated ${arredondamento}`}
        >
          {url ? (
            // <img> e não next/image: a URL é do Storage de quem hospeda, e o
            // allowlist de domínios do next/image é fechado em build.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={rotulo} className={`h-full w-full object-cover ${arredondamento}`} />
          ) : (
            <span className="text-xs text-text-muted">{t("Sem imagem")}</span>
          )}
        </div>
        <input
          ref={entrada}
          id={id}
          type="file"
          accept="image/png,image/jpeg"
          disabled={enviando}
          onChange={(e) => {
            const arquivo = e.target.files?.[0];
            if (arquivo) void enviar(arquivo);
          }}
          className="max-w-xs text-sm file:mr-3 file:cursor-pointer file:rounded-sm file:border file:border-border file:bg-surface-elevated file:px-3 file:py-1.5 file:text-sm"
        />
        {url ? (
          <Button type="button" variant="outline" onClick={() => void remover()} disabled={enviando}>
            {t("Remover")}
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{ajuda ?? t("PNG ou JPG, até 512 KB.")}</p>
    </div>
  );
}
