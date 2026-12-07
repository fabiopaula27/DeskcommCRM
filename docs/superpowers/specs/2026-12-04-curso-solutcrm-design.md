# Curso SOLUTCRM dentro do CRM — design

## Intenção
O dono quer o curso em imagens (mesmo formato de deskcomm.com.br/curso: módulos à
esquerda, cada lição com os modos **Ler** e **Simular**) para TODOS os módulos, com
o nome e as telas do **SOLUTCRM**, servido dentro do próprio CRM para os usuários
dele aprenderem o sistema.

## Objetivos
- `https://solutcrm.gestordaweb.com.br/curso` abre o curso completo (Ler + Simular, busca).
- Toda foto mostra o SOLUTCRM real (marca, telas do fork: Home, Evolution, agenda…).
- Nenhum texto do curso diz "DeskComm"/"Deskcomm"; diz "SOLUTCRM".
- Item "Curso" no menu do CRM (rodapé) leva até ele.

## Não-objetivos
- Reescrever o curso em React (abordagem B, recusada).
- Inglês/espanhol nesta entrega (só pt-BR).
- Lições novas além das que existem, exceto ajustar as que quebraram e a Home.

## Abordagens
- **A (escolhida):** gerador existente (`curso/montar.ts`, `curso/capturar.ts`) produz
  HTML + JPGs; saída vai para `public/curso/` e sai no deploy normal.
- B: tela `/app/curso` em React — várias vezes o trabalho para o mesmo resultado.

## Como
1. **Marca:** trocar "DeskComm/Deskcomm" por "SOLUTCRM" em `curso/montar.ts` e nas
   lições (`curso/licoes/*.json`).
2. **Ambiente de foto:** Supabase local com `baseline.sql` + app em `next build && next start`
   com marca SOLUTCRM (`platform_branding`) + seed de demonstração
   (`curso/semear-demonstracao.ts`).
3. **Consertar lições** cujos alvos não existem mais no fork (os testes `curso/*.test.ts`
   e a saída de `capturar.ts` listam quais); acrescentar lição curta da Home.
4. **Capturar** todos os módulos (`pnpm curso:capturar`), depois montar com
   `CURSO_BASE="/curso/"` (`pnpm curso:montar`) para documento HTML completo.
5. **Servir:** copiar a saída para `public/curso/` (index.html + capturas). Acesso só
   para quem está logado (decisão do agente): o proxy já exige sessão para `.html`;
   as imagens `.jpg` passam pelo matcher sem sessão (aceito: são fotos de dados fictícios).
6. **Menu:** item `{ href: "/curso", label: "Curso" }` no grupo do rodapé do `NAV_CATALOG`,
   abrindo em nova aba.

## Restrições
- Fotos só com dados de demonstração (nunca dados reais de cliente).
- Tamanho do repositório: JPGs comprimidos; se passar de ~150 MB, reavaliar.

## Deixado para quem constrói
- Ordem exata dos consertos de lição; qualidade/tamanho do JPG; texto da lição Home.
