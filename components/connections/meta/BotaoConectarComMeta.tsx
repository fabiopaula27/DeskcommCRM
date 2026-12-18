"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useEmbeddedSignup } from "@/hooks/channels/useOfficialChannel";
import { useT } from "@/hooks/i18n/useT";
import { VERSAO_PADRAO_DA_GRAPH } from "@/lib/graph-version";
import { carregarFacebookSdk, type FBLoginResposta } from "./facebook-sdk";

type Modo = "novo" | "coexistencia";
interface Ids {
  phone_number_id: string;
  waba_id: string;
  modo: Modo;
}

/** Só a janela da Meta fala com este listener; qualquer outra origem é ignorada. */
function origemDaMeta(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === "facebook.com" || host.endsWith(".facebook.com");
  } catch {
    return false;
  }
}

export function BotaoConectarComMeta(props: {
  appId: string;
  configId: string;
  /** Versão da Graph vinda do GET do canal; o cliente não lê env do servidor. */
  graphVersion?: string;
  onConectado: () => void;
}) {
  const { appId, configId, graphVersion, onConectado } = props;
  const t = useT();
  const signup = useEmbeddedSignup();
  const [abrindo, setAbrindo] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  // O `code` (FB.login) e os ids (postMessage) chegam por caminhos separados e em
  // qualquer ordem; só se envia ao servidor com os dois em mãos.
  const ids = useRef<Ids | null>(null);
  const code = useRef<string | null>(null);
  const cancelado = useRef(false);
  const enviado = useRef(false);

  function talvezEnviar() {
    if (enviado.current || cancelado.current || !ids.current || !code.current) return;
    enviado.current = true;
    const corpo = { code: code.current, ...ids.current };
    code.current = null;
    signup.mutate(corpo, {
      onSuccess: (r) => {
        toast.success(`${t("Conectado:")} ${r.data.displayName} ${r.data.phoneNumber ?? ""}`.trim());
        onConectado();
      },
      onSettled: () => setAbrindo(false),
    });
  }

  useEffect(() => {
    function ouvir(ev: MessageEvent) {
      if (!origemDaMeta(ev.origin)) return;
      let msg: unknown = ev.data;
      if (typeof msg === "string") {
        try {
          msg = JSON.parse(msg);
        } catch {
          return;
        }
      }
      if (!msg || typeof msg !== "object") return;
      const m = msg as { type?: string; event?: string; data?: Record<string, unknown> };
      if (m.type !== "WA_EMBEDDED_SIGNUP") return;
      if (m.event === "CANCEL" || m.event === "ERROR") {
        cancelado.current = true;
        ids.current = null;
        code.current = null;
        setAbrindo(false);
        setAviso(t("Conexão cancelada. Nada foi salvo — abra a janela de novo quando quiser."));
        return;
      }
      const modo: Modo | null =
        m.event === "FINISH"
          ? "novo"
          : m.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
            ? "coexistencia"
            : null;
      if (!modo) return;
      const pn = m.data?.phone_number_id;
      const waba = m.data?.waba_id;
      if (typeof pn !== "string" || typeof waba !== "string" || !pn || !waba) return;
      ids.current = { phone_number_id: pn, waba_id: waba, modo };
      talvezEnviar();
    }
    window.addEventListener("message", ouvir);
    return () => window.removeEventListener("message", ouvir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function abrir() {
    setAviso(null);
    ids.current = null;
    code.current = null;
    cancelado.current = false;
    enviado.current = false;
    setAbrindo(true);
    try {
      const fb = await carregarFacebookSdk(appId, graphVersion ?? VERSAO_PADRAO_DA_GRAPH);
      fb.login(
        (r: FBLoginResposta) => {
          const c = r?.authResponse?.code;
          if (!c) {
            ids.current = null;
            setAbrindo(false);
            setAviso(t("Conexão cancelada. Nada foi salvo — abra a janela de novo quando quiser."));
            return;
          }
          code.current = c;
          talvezEnviar();
        },
        {
          config_id: configId,
          response_type: "code",
          override_default_response_type: true,
          extras: {
            setup: {},
            featureType: "whatsapp_business_app_onboarding",
            sessionInfoVersion: "3",
          },
        },
      );
    } catch {
      setAbrindo(false);
      setAviso(t("Não foi possível abrir a janela da Meta. Verifique bloqueadores de pop-up e tente de novo."));
    }
  }

  const ocupado = abrindo || signup.isPending;
  return (
    <div className="flex flex-col gap-2">
      <Button type="button" onClick={abrir} disabled={ocupado} data-testid="btn-conectar-meta">
        {signup.isPending
          ? t("Conectando…")
          : abrindo
            ? t("Aguardando a janela da Meta…")
            : t("Conectar com a Meta")}
      </Button>
      {aviso ? (
        <p className="text-sm text-muted-foreground" data-testid="aviso-janela-meta">
          {aviso}
        </p>
      ) : null}
    </div>
  );
}
