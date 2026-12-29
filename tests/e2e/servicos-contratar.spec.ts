/**
 * E2E [P1] — menu Serviços do cliente (spec 2026-12-29-menu-servicos §tela).
 * O admin da empresa acha "Serviços" no menu, vê o serviço do catálogo que é
 * para TODAS as empresas e o que é só para a dele, e NÃO vê o de outra empresa
 * nem o arquivado. Contratar pede o provedor conectado: fica fora do CI (ver
 * FORA_DO_CI em e2e.yml) até o dublê da Stripe aceitar `price_data.product_data`.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import { test, expect } from "./helpers/test";
import { criarPessoa, db, entrar, inserir } from "./helpers/cobranca";

const sufixo = randomUUID().slice(0, 8);
const EVIDENCIA = "evidence/servicos-contratar";

test("o cliente vê só os serviços que são para ele", async ({ page }) => {
  mkdirSync(EVIDENCIA, { recursive: true });
  const pessoas: string[] = [];
  const orgs: string[] = [];
  const servicos: string[] = [];
  try {
    const pessoa = await criarPessoa("servicos", sufixo);
    pessoas.push(pessoa.id);
    const minha = await inserir("organizations", { slug: `srv-${sufixo}`, display_name: `Srv ${sufixo}`, legal_name: "Srv", onboarded_at: new Date().toISOString() });
    const outra = await inserir("organizations", { slug: `srv-o-${sufixo}`, display_name: `Outra ${sufixo}`, legal_name: "Outra", onboarded_at: new Date().toISOString() });
    orgs.push(minha, outra);
    const v = await db.from("user_organizations").insert({ organization_id: minha, user_id: pessoa.id, role: "admin", accepted_at: new Date().toISOString() });
    if (v.error) throw v.error;
    const base = { preco_cents: 9900, cobranca: "unica", efeito: "outro" };
    servicos.push(
      await inserir("cobranca_servicos", { ...base, nome: `Para todos ${sufixo}` }),
      await inserir("cobranca_servicos", { ...base, nome: `Só meu ${sufixo}`, organizacao_alvo: minha }),
      await inserir("cobranca_servicos", { ...base, nome: `Da outra ${sufixo}`, organizacao_alvo: outra }),
      await inserir("cobranca_servicos", { ...base, nome: `Arquivado ${sufixo}`, arquivado_em: new Date().toISOString() }),
    );

    await entrar(page, pessoa.email);
    await page.goto("/app/settings/servicos");
    await expect(page.getByText(`Para todos ${sufixo}`)).toBeVisible();
    await expect(page.getByText(`Só meu ${sufixo}`)).toBeVisible();
    await expect(page.getByText(`Da outra ${sufixo}`)).toHaveCount(0);
    await expect(page.getByText(`Arquivado ${sufixo}`)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Contratar" }).first()).toBeVisible();
    await page.screenshot({ path: `${EVIDENCIA}/catalogo-do-cliente.png`, fullPage: true });
  } finally {
    if (servicos.length) await db.from("cobranca_servicos").delete().in("id", servicos);
    if (orgs.length) await db.from("organizations").delete().in("id", orgs);
    for (const id of pessoas) await db.auth.admin.deleteUser(id);
  }
});
