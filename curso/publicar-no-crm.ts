/**
 * Publica no CRM as saídas do gerador (curso/montar.ts), uma por público:
 *
 *   pnpm exec tsx curso/publicar-no-crm.ts <saida-cliente> <saida-equipe>
 *
 * - cliente: index.html -> lib/curso/paginas/cliente.ts; fotos -> public/curso/capturas/
 * - equipe: index.html -> lib/curso/paginas/equipe.ts; fotos só da equipe (Admin e módulos fora
 *   do cliente, ver fotoSoDaEquipe) -> curso-equipe/capturas/
 *   (fora de public/: só a rota autenticada as serve); o resto sai em public/curso/capturas/.
 *
 * O curso do cliente é conferido ANTES de qualquer escrita: nada do Admin pode vazar para ele.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MODULOS_FORA_DO_CLIENTE, fotoSoDaEquipe } from "./publico";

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

type ModuloDaFoto = { id: string; tela: string };

export function separarFotos(
  capturas: Record<string, { foto: string }>,
  moduloDaChave: (chave: string) => ModuloDaFoto | undefined,
): { app: string[]; equipe: string[] } {
  const app: string[] = [];
  const equipe: string[] = [];
  for (const [chave, c] of Object.entries(capturas)) {
    const nome = nomeDoArquivo(c.foto);
    const modulo = moduloDaChave(chave);
    if (modulo === undefined) {
      if (!chave.startsWith("demo-")) {
        throw new Error(`foto sem módulo conhecido e que não é de jornada: ${chave}`);
      }
      app.push(nome);
    } else if (fotoSoDaEquipe(modulo)) equipe.push(nome);
    else app.push(nome);
  }
  return { app, equipe };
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

function moduloPorChave(dados: Dados): (chave: string) => ModuloDaFoto | undefined {
  const modulos = new Map((dados.modulos ?? []).map((m) => [m.id, m]));
  return (chave) => modulos.get(chave.split("--")[0] ?? chave);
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

  const dadosCliente = lerDados(htmlCliente);
  const dadosEquipe = lerDados(htmlEquipe);
  const fotosCliente = separarFotos(dadosCliente.capturas ?? {}, moduloPorChave(dadosCliente));
  const fotosEquipe = separarFotos(dadosEquipe.capturas ?? {}, moduloPorChave(dadosEquipe));
  if (fotosCliente.equipe.length > 0) {
    throw new Error(`curso do cliente com foto só da equipe: ${fotosCliente.equipe.join(", ")}`);
  }
  // A página da equipe precisa apontar cada foto só da equipe para a pasta protegida.
  for (const c of Object.values(dadosEquipe.capturas ?? {})) {
    const nome = nomeDoArquivo(c.foto);
    if (fotosEquipe.equipe.includes(nome) && !c.foto.includes("/curso/equipe/")) {
      throw new Error(`curso da equipe aponta foto só da equipe para fora de /curso/equipe/: ${c.foto}`);
    }
  }

  const publicas = path.join(raiz, "public", "curso", "capturas");
  const protegidas = path.join(raiz, "curso-equipe", "capturas");
  recriar(publicas);
  recriar(protegidas);
  copiar(path.join(saidaCliente, "capturas"), fotosCliente.app, publicas);
  copiar(path.join(saidaEquipe, "capturas"), fotosEquipe.app, publicas);
  copiar(path.join(saidaEquipe, "capturas"), fotosEquipe.equipe, protegidas);

  writeFileSync(
    path.join(raiz, "lib", "curso", "paginas", "cliente.ts"),
    modulo("HTML_CLIENTE", htmlCliente),
  );
  writeFileSync(
    path.join(raiz, "lib", "curso", "paginas", "equipe.ts"),
    modulo("HTML_EQUIPE", htmlEquipe),
  );
  console.info(
    `publicado: ${fotosCliente.app.length} fotos do cliente, ${fotosEquipe.equipe.length} só da equipe`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  principal();
}
