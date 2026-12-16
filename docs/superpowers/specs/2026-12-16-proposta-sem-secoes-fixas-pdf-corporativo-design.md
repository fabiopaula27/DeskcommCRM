# Proposta sem seções fixas, PDF corporativo e parcelamento no fim (design curto)

Data: 2026-12-16 · Fork SOLUTCRM · Aprovado pelo dono no chat.

Este documento ajusta a entrega de
`2026-12-15-proposta-parcelas-secoes-contrato-design.md`.

## Intenção

O dono achou três problemas na entrega anterior:

- a proposta nova vinha com as seções do modelo de conteúdo já preenchidas;
- o PDF ficou feio;
- o parcelamento estava no formulário errado.

Ele quer que a proposta comece limpa, que o PDF tenha cara corporativa e que o
parcelamento seja montado a partir do total real dos produtos.

## Objetivos

1. **Proposta nova sem seções.**
   - Ela nasce com `secoes = []` (modo seções livres, lista vazia) e sem
     `template_slug`.
   - Não aparecem o seletor "Modelo do documento" nem o quadro de pendências do
     modelo.
   - As seções entram só pelo painel lateral (as 17, OBSERVAÇÕES e a
     personalizada). Sem modelo, a seção adicionada começa vazia.
   - As propostas que já existem ficam como estão.
2. **PDF corporativo.** Os visuais passam a ser só três:
   - `padrao`, o atual, para as propostas antigas;
   - `executivo`, a opção A escolhida;
   - `minimalista`, a opção C escolhida.

   Os slugs `classico`, `moderno`, `corporativo`, `elegante` e `contrato_verde`
   saem. Se algum desses estiver gravado numa proposta, ela é lida como
   `executivo`. O default de proposta nova é `executivo`. O default da coluna
   no banco continua `'padrao'`, e não há migration.
   - **Executivo (A):**
     - faixa superior azul-escura (#1F2A44) com o logo e o nome da empresa à
       esquerda; à direita, o título ("CONTRATO Nº 18" ou "PROPOSTA
       COMERCIAL") e a data de emissão;
     - uma linha fina na cor da marca logo abaixo;
     - os dados das partes em dois quadros com borda: Contratante e
       Contratado no contrato; Cliente e Empresa na proposta;
     - títulos de seção com o número numa etiqueta na cor da marca;
     - tabelas com cabeçalho escuro e linhas alternadas;
     - o total numa caixa escura alinhada à direita;
     - as assinaturas, quando é contrato;
     - rodapé com contato e "Página X de Y".
   - **Minimalista (C):**
     - fundo branco;
     - cabeçalho com o logo à esquerda e a empresa, o CNPJ e o telefone à
       direita, sobre uma linha fina;
     - título grande e leve ("Contrato **nº 18**");
     - uma faixa com três dados: cliente, documento e vigência ou validade;
     - seções numeradas 01, 02… com o número na cor da marca;
     - tabelas só com linhas finas;
     - o total com o valor na cor da marca;
     - as assinaturas, quando é contrato.

   A cor de destaque é o `accent_hex` da organização. Sem ele, usa #2E6BD8.
   Valem as regras de antes: só a marca da organização, a margem superior em
   todas as páginas e as assinaturas por último.
3. **Parcelamento.**
   - Sai da "Nova proposta".
   - No editor, fica por último, depois dos produtos e do total.
   - "Gerar parcelas" divide o total dos produtos pela quantidade.
   - Se a soma das parcelas diferir do total, o aviso diz: "A soma das
     parcelas (R$ X) não bate com o total dos produtos (R$ Y)." Ele não
     bloqueia.

## Fora do escopo

- Link público.
- Migration.
- Alterar propostas antigas.

## Abordagem

Há um caminho só: reaproveitar o registro de visuais, as seções livres e o
`ParcelamentoEditor` que já existem. As alternativas seriam refazer cada uma
dessas peças do zero, e isso custaria mais sem mudar nada para o usuário.

## Fica com o builder

- Os detalhes tipográficos dos dois visuais, desde que fiéis às descrições
  acima e ao mockup aprovado em
  `.superpowers/brainstorm/230-1797426403/content/pdf-corporativo.html`.
