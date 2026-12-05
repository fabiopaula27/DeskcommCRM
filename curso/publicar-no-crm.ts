/**
 * Publica no CRM as saídas do gerador (curso/montar.ts), uma por público:
 *
 *   pnpm exec tsx curso/publicar-no-crm.ts <saida-cliente> <saida-equipe>
 *
 * - cliente: index.html -> lib/curso/paginas/cliente.ts; fotos -> public/curso/capturas/
 * - equipe: index.html -> lib/curso/paginas/equipe.ts; fotos do Admin -> curso-equipe/capturas/
 *   (fora de public/: só a rota autenticada as serve); as do /app saem em public/curso/capturas/.
 *
 * O curso do cliente é conferido ANTES de qualquer escrita: nada do Admin pode vazar para ele.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MODULOS_FORA_DO_CLIENTE } from "./publico";

type Dados = {
  modulos?: Array<{ id: string; tela: string }>;
  capturas?: Record<string, { foto: string }>;
};

function lerDados(html: string): Dados {
  const m = html.match(/<script id="dados" type="application\/json">([\s\S]*?)<\/script>/);
  const json = m?.[1];
  if (json === undefined) throw new Error('index.html sem <script id="dados">');
  return JSON.parse(json) as Dados;
}

function nomeDoArquivo(foto: string): string {
  return foto.split("/").pop() ?? foto;
}

function ehTelaDoAdmin(tela: string): boolean {
  return tela === "/admin" || tela.startsWith("/admin/");
}

export function separarFotos(
  capturas: Record<string, { foto: string }>,
  telaDaChave: (chave: string) => string | undefined,
): { app: string[]; admin: string[] } {
  const app: string[] = [];
  const admin: string[] = [];
  for (const [chave, c] of Object.entries(capturas)) {
    const nome = nomeDoArquivo(c.foto);
    const tela = telaDaChave(chave);
    if (tela === undefined) {
      if (!chave.startsWith("demo-")) {
        throw new Error(`foto sem módulo conhecido e que não é de jornada: ${chave}`);
      }
      app.push(nome);
    } else if (ehTelaDoAdmin(tela)) admin.push(nome);
    else app.push(nome);
  }
  return { app, admin };
}

export function conferirCursoDoCliente(html: string): void {
  const dados = lerDados(html);
  for (const m of dados.modulos ?? []) {
    if (ehTelaDoAdmin(m.tela)) {
      throw new Error(`curso do cliente contém módulo do Admin: ${m.id} (${m.tela})`);
    }
    if (MODULOS_FORA_DO_CLIENTE.includes(m.id)) {
      throw new Error(`curso do cliente contém módulo fora do cliente: ${m.id}`);
    }
  }
  if (html.includes("#m.admin-")) {
    throw new Error("curso do cliente referencia #m.admin-");
  }
  if (html.includes("/curso/equipe/")) {
    throw new Error("curso do cliente referencia /curso/equipe/");
  }
}

function telaPorChave(dados: Dados): (chave: string) => string | undefined {
  const telas = new Map((dados.modulos ?? []).map((m) => [m.id, m.tela]));
  return (chave) => telas.get(chave.split("--")[0] ?? chave);
}

function modulo(nomeExport: string, html: string): string {
  return `/* Gerado de curso/montar.ts — não editar à mão. */\n// prettier-ignore\nexport const ${nomeExport} = ${JSON.stringify(html)};\n`;
}

function recriar(pasta: string): void {
  rmSync(pasta, { recursive: true, force: true });
  mkdirSync(pasta, { recursive: true });
  writeFileSync(path.join(pasta, ".gitkeep"), "");
}

function copiar(origem: string, nomes: string[], destino: string): void {
  for (const n of nomes) {
    const de = path.join(origem, n);
    if (!existsSync(de)) throw new Error(`foto ausente na saída: ${de}`);
    copyFileSync(de, path.join(destino, n));
  }
}

function principal(): void {
  const [saidaCliente, saidaEquipe] = process.argv.slice(2);
  if (!saidaCliente || !saidaEquipe) {
    throw new Error("uso: tsx curso/publicar-no-crm.ts <saida-cliente> <saida-equipe>");
  }
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const htmlCliente = readFileSync(path.join(saidaCliente, "index.html"), "utf8");
  const htmlEquipe = readFileSync(path.join(saidaEquipe, "index.html"), "utf8");

  conferirCursoDoCliente(htmlCliente);

  const fotosCliente = separarFotos(
    lerDados(htmlCliente).capturas ?? {},
    telaPorChave(lerDados(htmlCliente)),
  );
  const fotosEquipe = separarFotos(
    lerDados(htmlEquipe).capturas ?? {},
    telaPorChave(lerDados(htmlEquipe)),
  );

  const publicas = path.join(raiz, "public", "curso", "capturas");
  const admin = path.join(raiz, "curso-equipe", "capturas");
  recriar(publicas);
  recriar(admin);
  copiar(path.join(saidaCliente, "capturas"), fotosCliente.app, publicas);
  copiar(path.join(saidaEquipe, "capturas"), fotosEquipe.app, publicas);
  copiar(path.join(saidaEquipe, "capturas"), fotosEquipe.admin, admin);

  writeFileSync(
    path.join(raiz, "lib", "curso", "paginas", "cliente.ts"),
    modulo("HTML_CLIENTE", htmlCliente),
  );
  writeFileSync(
    path.join(raiz, "lib", "curso", "paginas", "equipe.ts"),
    modulo("HTML_EQUIPE", htmlEquipe),
  );
  console.log(
    `publicado: ${fotosCliente.app.length} fotos do cliente, ${fotosEquipe.admin.length} do Admin`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  principal();
}
