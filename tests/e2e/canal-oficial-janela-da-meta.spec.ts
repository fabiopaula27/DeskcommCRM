/**
 * CONECTAR O CANAL OFICIAL PELA JANELA DA META (Embedded Signup), PELA TELA.
 *
 * O formulário manual (colar Phone Number ID, WABA ID e token) saiu; a aba de
 * Conexões › API Oficial agora abre a janela oficial da Meta. Esta spec prova o
 * caminho do leigo, de ponta a ponta, sem a Meta de verdade:
 *
 *   (1) instalação SEM App ID/config_id: a aba mostra aviso e NÃO mostra botão;
 *   (2) o dono do servidor cadastra chave secreta, App ID e config_id em
 *       `/admin/meta`;
 *   (3) o admin da organização clica "Conectar com a Meta"; o SDK falso abre uma
 *       janela em `https://www.facebook.com/...` que emite `WA_EMBEDDED_SIGNUP`
 *       `FINISH` com os ids, e o `FB.login` falso devolve um `code`; a tela mostra
 *       o canal conectado com o número, o estado do webhook e o do registro, e
 *       "Ver PIN" mostra 6 dígitos.
 *
 * ═══ OS DOIS DUBLÊS ═══
 *
 *  - **SDK do Facebook**: `page.route("https://connect.facebook.net/**")` serve um
 *    `FB` falso. A janela é um iframe numa URL de `www.facebook.com` também
 *    interceptada — o listener da tela só aceita `postMessage` de `*.facebook.com`,
 *    e é essa origem que o dublê precisa ter (uma mensagem da própria página seria
 *    corretamente ignorada).
 *  - **Graph API**: um receptor HTTP nesta spec, em `127.0.0.1:3994`. O servidor
 *    sob teste nasce com `META_GRAPH_BASE_URL=http://127.0.0.1:3994` (gravado pelo
 *    `scripts/gerar-env-e2e.sh`). Ele responde à troca do `code`, à validação, ao
 *    webhook e RECUSA o `/register` — é o caso que exibe "Tentar de novo" e "Ver PIN".
 *
 * ═══ O QUE ESTA SPEC NÃO PROVA ═══
 *
 * A Meta de verdade (domínio no Facebook Login for Business, configuração com
 * coexistência, número real). Isso é prova manual — checklist em
 * `evidence/meta-embedded-signup/README.md`.
 */
import { createServer, type Server, type ServerResponse } from "node:http";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoAdmin, loginComoDono } from "./helpers/login-admin";
import { expect, test } from "./helpers/test";
import { afirmarDonoDoServidor, idPorEmail } from "./utils/precondicao";

const PORTA_DA_GRAPH = 3994;
const SUFIXO = String(Date.now()).slice(-8);
const PN = `91${SUFIXO}`;
const WABA = `92${SUFIXO}`;
const TELEFONE = `+55119${SUFIXO}`;
const APP_ID = `77${SUFIXO}`;
const CONFIG_ID = `88${SUFIXO}`;
const APP_SECRET = "e2e0meta0segredo0nao0e0de0verdade".slice(0, 32);
const CODE = "codigo-do-dubleh-e2e";

const { url, serviceRole } = credenciaisSupabaseDeTeste();
const db = createClient(url, serviceRole, { auth: { autoRefreshToken: false, persistSession: false } });

const EVIDENCIA = path.join(process.cwd(), "evidence", "meta-embedded-signup");
function evidencia(nome: string): string {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  return path.join(EVIDENCIA, nome);
}

/** O que o receptor viu — para provar que o servidor falou com a "Graph". */
const chamadas: string[] = [];
let receptor: Server | null = null;

function responder(res: ServerResponse, status: number, corpo: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(corpo));
}

function subirGraph(): Promise<void> {
  receptor = createServer((req, res) => {
    const u = new URL(req.url ?? "/", `http://127.0.0.1:${PORTA_DA_GRAPH}`);
    // Tira a versão (`/v22.0/...`): o receptor não depende dela.
    const caminho = u.pathname.replace(/^\/v\d+(\.\d+)?/, "");
    chamadas.push(`${req.method} ${caminho}`);
    if (caminho === "/oauth/access_token") {
      const ok = u.searchParams.get("code") === CODE && u.searchParams.get("client_id") === APP_ID;
      return ok
        ? responder(res, 200, { access_token: `EAAduble${SUFIXO}`, token_type: "bearer" })
        : responder(res, 400, { error: { message: "code inválido (dublê)", code: 100 } });
    }
    if (req.method === "GET" && caminho === `/${PN}`) {
      return responder(res, 200, {
        display_phone_number: TELEFONE,
        verified_name: "Loja Dublê E2E",
        quality_rating: "GREEN",
      });
    }
    if (req.method === "GET" && caminho === `/${WABA}/phone_numbers`) {
      return responder(res, 200, { data: [{ id: PN }] });
    }
    if (req.method === "POST" && caminho === `/${PN}/register`) {
      return responder(res, 400, {
        error: { message: "O número ainda está no aplicativo (dublê)", code: 133005 },
      });
    }
    if (req.method === "POST" && (caminho === `/${WABA}/subscribed_apps` || caminho === `/${PN}`)) {
      return responder(res, 200, { success: true });
    }
    return responder(res, 404, { error: { message: `rota não prevista no dublê: ${caminho}` } });
  });
  return new Promise((resolve, reject) => {
    receptor!.once("error", reject);
    receptor!.listen(PORTA_DA_GRAPH, "127.0.0.1", () => resolve());
  });
}

/** SDK falso: `FB.login` abre a "janela" (iframe em facebook.com) e devolve o code. */
const SDK_FALSO = `
window.FB = {
  init: function (o) { window.__fbInit = o; },
  login: function (cb, opts) {
    window.__fbLoginOpts = opts;
    var f = document.createElement('iframe');
    f.src = 'https://www.facebook.com/__duble-cadastro-incorporado';
    f.style.display = 'none';
    document.body.appendChild(f);
    setTimeout(function () { cb({ authResponse: { code: ${JSON.stringify(CODE)} }, status: 'connected' }); }, 400);
  }
};
if (typeof window.fbAsyncInit === 'function') window.fbAsyncInit();
`;

const JANELA_FALSA = `<!doctype html><script>
parent.postMessage(JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH',
  data: { phone_number_id: ${JSON.stringify(PN)}, waba_id: ${JSON.stringify(WABA)} } }), '*');
</script>`;

// ── Estado compartilhado a devolver ao fim ────────────────────────────────────
let appAntes: Record<string, unknown> | null = null;
let orgDoAdmin: string | null = null;
let sessaoAntes: Record<string, unknown> | null = null;

async function limparCadastroIncorporado(): Promise<void> {
  const { error } = await db
    .from("platform_meta_app")
    .update({ app_id: null, embedded_signup_config_id: null })
    .eq("id", 1);
  if (error) throw new Error(`limparCadastroIncorporado: ${error.message}`);
}

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.describe("Canal oficial pela janela da Meta (Embedded Signup)", () => {
  test.beforeAll(async () => {
    const creds = lerCreds();
    await afirmarDonoDoServidor(creds.users.dono!.email);
    const adminId = await idPorEmail(creds.users.admin!.email);
    const { data: vinculo } = await db
      .from("user_organizations")
      .select("organization_id")
      .eq("user_id", adminId)
      .eq("role", "admin")
      .limit(1)
      .maybeSingle();
    orgDoAdmin = (vinculo as { organization_id: string } | null)?.organization_id ?? null;
    expect(orgDoAdmin, "o admin do seed não tem organização").toBeTruthy();

    const { data: app } = await db.from("platform_meta_app").select("*").eq("id", 1).maybeSingle();
    appAntes = (app as Record<string, unknown> | null) ?? null;
    const { data: sessao } = await db
      .from("channel_sessions")
      .select(
        "id, meta_phone_number_id, meta_waba_id, meta_token_encrypted, phone_number, display_name, status, archived_at",
      )
      .eq("organization_id", orgDoAdmin!)
      .eq("provider", "meta_cloud")
      .maybeSingle();
    sessaoAntes = (sessao as Record<string, unknown> | null) ?? null;

    await subirGraph();
  });

  test.afterAll(async () => {
    await new Promise<void>((r) => (receptor ? receptor.close(() => r()) : r()));
    // Devolve a instalação ao que era: a linha do app e a sessão oficial da org.
    if (appAntes) await db.from("platform_meta_app").upsert(appAntes);
    else await db.from("platform_meta_app").delete().eq("id", 1);
    if (orgDoAdmin) {
      if (sessaoAntes) await db.from("channel_sessions").update(sessaoAntes).eq("id", sessaoAntes.id as string);
      else await db.from("channel_sessions").delete().eq("organization_id", orgDoAdmin).eq("meta_phone_number_id", PN);
    }
  });

  test("(1) sem App ID/config_id a aba mostra aviso, e nenhum botão quebrado", async ({ page }) => {
    await limparCadastroIncorporado();
    await loginComoAdmin(page, lerCreds());
    // O servidor memoiza a configuração por até 30 s; recarrega até o aviso aparecer.
    await expect(async () => {
      await page.goto("/app/connections?aba=oficial");
      await expect(page.getByTestId("meta-nao-configurada")).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 45_000, intervals: [2_000, 5_000] });
    await expect(page.getByTestId("btn-conectar-meta")).toHaveCount(0);
    await page.screenshot({ path: evidencia("01-sem-configuracao.png"), fullPage: true });
  });

  test("(2) o dono do servidor cadastra chave, App ID e config_id em /admin/meta", async ({ page }) => {
    await loginComoDono(page, lerCreds());
    await page.goto("/admin/meta");
    await page.getByTestId("meta-app-secret").fill(APP_SECRET);
    await page.getByTestId("meta-salvar").click();
    await expect(page.getByText(/chave secreta salva/i)).toBeVisible({ timeout: 15_000 });

    await page.getByTestId("meta-app-id").fill(APP_ID);
    await page.getByTestId("meta-config-id").fill(CONFIG_ID);
    await page.getByTestId("meta-salvar-cadastro").click();
    await expect(page.getByText(/configuração da janela da meta salva/i)).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await expect(page.getByTestId("meta-app-id")).toHaveValue(APP_ID);
    await expect(page.getByTestId("meta-config-id")).toHaveValue(CONFIG_ID);
    await page.screenshot({ path: evidencia("02-admin-cadastrado.png"), fullPage: true });
  });

  test("(3) o admin conecta pela janela: conectado, webhook, registro e PIN", async ({ page }) => {
    await page.route("https://connect.facebook.net/**", (r) =>
      r.fulfill({ status: 200, contentType: "application/javascript", body: SDK_FALSO }),
    );
    await page.route("https://www.facebook.com/__duble-cadastro-incorporado**", (r) =>
      r.fulfill({ status: 200, contentType: "text/html", body: JANELA_FALSA }),
    );

    await loginComoAdmin(page, lerCreds());
    await expect(async () => {
      await page.goto("/app/connections?aba=oficial");
      await expect(page.getByTestId("btn-conectar-meta")).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 45_000, intervals: [2_000, 5_000] });
    await page.screenshot({ path: evidencia("03-botao.png"), fullPage: true });

    const resposta = page.waitForResponse(
      (r) => r.url().includes("/api/v1/channels/official/embedded-signup") && r.request().method() === "POST",
      { timeout: 60_000 },
    );
    await page.getByTestId("btn-conectar-meta").click();
    expect((await resposta).status()).toBe(200);

    // O SDK recebeu o config_id DESTA instalação, e o servidor trocou o code na "Graph".
    expect(await page.evaluate(() => (window as unknown as { __fbLoginOpts?: { config_id?: string } }).__fbLoginOpts?.config_id)).toBe(CONFIG_ID);
    expect(chamadas).toContain("GET /oauth/access_token");
    expect(chamadas).toContain(`POST /${PN}/register`);

    // O registro recusado aparece como aviso, não como sucesso mudo.
    await expect(page.getByTestId("aviso-janela-meta")).toContainText(/ainda não foi registrado/i);

    await expect(page.getByTestId("canal-conectado")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("canal-conectado")).toContainText(TELEFONE);
    await expect(page.getByTestId("canal-conectado")).toContainText(PN);
    await expect(page.getByText(/Webhook registrado pela instalação|Cole isto no painel da Meta/)).toBeVisible();

    const registro = page.getByTestId("registro-do-numero");
    await expect(registro).toBeVisible();
    await expect(registro).toContainText(/ainda está no aplicativo/i);
    await expect(registro.getByRole("button", { name: /tentar de novo/i })).toBeVisible();
    await page.screenshot({ path: evidencia("04-conectado-registro-pendente.png"), fullPage: true });

    await registro.getByRole("button", { name: /ver pin/i }).click();
    await expect(registro.locator("code")).toHaveText(/^\d{6}$/);
    await page.screenshot({ path: evidencia("05-pin.png"), fullPage: true });
  });
});
