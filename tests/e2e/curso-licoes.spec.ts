/**
 * Prova pela tela do curso com lições (/curso e /curso/equipe).
 *
 * Fora do CI (`FORA_DO_CI` em .github/workflows/e2e.yml): o curso publicado
 * vem das fotos da bancada, com a marca da bancada pintada nelas — a prova é
 * local, contra o `next start` da bancada depois de `curso/publicar-no-crm.ts`
 * e de um `next build` (as páginas entram como módulo TS).
 *
 * A conta do curso da equipe é o platform admin da instalação (a do
 * `scripts/bootstrap-owner.ts`). Depois de `curso/semear-demonstracao.ts` ela
 * muda de e-mail e senha; passe-os em CURSO_LOGIN_EMAIL e CURSO_LOGIN_SENHA.
 * Sem eles, vale o OWNER_EMAIL/OWNER_PASSWORD do .env.e2e.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "./helpers/test";

const EVIDENCIA = path.join(process.cwd(), "evidence/curso-licoes");
mkdirSync(EVIDENCIA, { recursive: true });

const NOMES_ANTIGOS = /DeskComm|Deskcomm|AtendeMax/;

type Dados = {
  largura: number;
  altura: number;
  modulos: Array<{ id: string; tela: string; licoes: Array<{ id: string; passos: Array<{ id: string }> }> }>;
  capturas: Record<string, { foto: string; clicar: { x: number; y: number; w: number; h: number } | null }>;
};

async function dadosDoCurso(page: Page): Promise<Dados> {
  return page.evaluate(
    () => JSON.parse(document.getElementById("dados")!.textContent!) as Dados,
  );
}

async function entrarComoAdminDaPlataforma(page: Page): Promise<void> {
  const email = process.env.CURSO_LOGIN_EMAIL ?? process.env.OWNER_EMAIL;
  const senha = process.env.CURSO_LOGIN_SENHA ?? process.env.OWNER_PASSWORD;
  if (!email || !senha) throw new Error("defina CURSO_LOGIN_EMAIL/CURSO_LOGIN_SENHA (ou OWNER_* no .env.e2e)");
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
}

test.describe.configure({ mode: "serial", timeout: 90_000 });

test.describe("curso com lições", () => {
  test("/curso abre sem login, com a marca da instalação e sem o Admin", async ({ page }) => {
    const resposta = await page.goto("/curso");
    expect(resposta?.status()).toBe(200);
    await expect(page.locator("#menu-grupos .grupo-titulo").first()).toBeVisible();
    expect(await page.content()).not.toMatch(NOMES_ANTIGOS);
    const menu = page.locator("#menu-grupos");
    await expect(menu).not.toContainText("Admin da plataforma");
    await expect(menu).not.toContainText("Atualização do sistema");
  });

  test("ler: inbox › conhecendo a tela tem 6 passos, todos com foto carregada", async ({ page }) => {
    await page.goto("/curso#l.inbox.conhecendo-a-tela");
    const passos = page.locator("#vista section.passo");
    await expect(passos).toHaveCount(6);
    for (let i = 0; i < 6; i++) {
      const img = passos.nth(i).locator("figure.tela img");
      await img.scrollIntoViewIfNeeded();
      await expect
        .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), {
          message: `foto do passo ${i + 1}`,
        })
        .toBeGreaterThan(0);
      expect(await img.getAttribute("src")).toMatch(/^\/curso\/capturas\/inbox--conhecendo-a-tela--p\d\.jpg$/);
    }
    expect(await page.content()).not.toMatch(NOMES_ANTIGOS);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(EVIDENCIA, "ler.png") });
  });

  test("simular: clicar no alvo do passo 2 leva ao passo 3", async ({ page }) => {
    await page.goto("/curso#s.inbox.conhecendo-a-tela");
    const painel = page.locator("#simulador .painel");
    await expect(painel).toContainText("Passo 1 de 6");
    await page.locator('#simulador [data-sim="avancar"]').click();
    await expect(painel).toContainText("Passo 2 de 6");

    const dados = await dadosDoCurso(page);
    const clicar = dados.capturas["inbox--conhecendo-a-tela--p2"]!.clicar!;
    expect(clicar).toBeTruthy();
    const img = page.locator("#simulador figure.tela img");
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

    // Onde o alvo DEVE estar, medido na foto; e onde ele ESTÁ, medido no botão.
    const foto = await img.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
    const alvo = page.locator("#simulador .alvo-clique");
    const caixa = await alvo.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
    const escala = foto.width / dados.largura;
    const esperado = {
      x: foto.x + (clicar.x + clicar.w / 2) * escala,
      y: foto.y + (clicar.y + clicar.h / 2) * (foto.height / dados.altura),
    };
    const centro = { x: caixa.x + caixa.width / 2, y: caixa.y + caixa.height / 2 };
    expect(Math.abs(centro.x - esperado.x)).toBeLessThan(3);
    expect(Math.abs(centro.y - esperado.y)).toBeLessThan(3);

    await page.screenshot({ path: path.join(EVIDENCIA, "simular.png") });
    await page.mouse.click(centro.x, centro.y);
    await expect(painel).toContainText("Passo 3 de 6");
  });

  test("/curso/equipe sem sessão vai para o login", async ({ page }) => {
    await page.goto("/curso/equipe");
    await expect(page).toHaveURL(/\/login/);
  });

  test("/curso/equipe como platform admin mostra o Admin e as fotos internas", async ({ page }) => {
    await entrarComoAdminDaPlataforma(page);
    const resposta = await page.goto("/curso/equipe");
    expect(resposta?.status()).toBe(200);
    await expect(page.locator("#menu-grupos")).toContainText("Admin da plataforma");
    expect(await page.content()).not.toMatch(NOMES_ANTIGOS);

    const dados = await dadosDoCurso(page);
    const admin = dados.modulos.find((m) => m.tela.startsWith("/admin"))!;
    await page.goto(`/curso/equipe#l.${admin.id}.${admin.licoes[0]!.id}`);
    const img = page.locator("#vista section.passo figure.tela img").first();
    await expect(img).toHaveAttribute("src", /^\/curso\/equipe\/capturas\//);
    await expect
      .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth))
      .toBeGreaterThan(0);
    await page.screenshot({ path: path.join(EVIDENCIA, "equipe.png") });
  });

  test("/curso/en volta para /curso", async ({ page }) => {
    await page.goto("/curso/en");
    await expect(page).toHaveURL(/\/curso\/?(#.*)?$/);
    expect(new URL(page.url()).pathname).toBe("/curso");
  });
});
