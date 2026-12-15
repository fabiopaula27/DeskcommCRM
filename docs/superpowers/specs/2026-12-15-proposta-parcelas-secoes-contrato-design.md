# Proposta: parcelas, seções livres, contrato e visuais de PDF — design

Data: 2026-12-15 · Fork SOLUTCRM · Abordagem A aprovada pelo dono.

## Intenção

O dono monta propostas e contratos para clientes de agência (ex.: o "Contrato nº 18"
da Agência Gestor da Web). Hoje a proposta tem:

- condição de pagamento só em texto livre;
- uma lista FIXA de seções vinda de um modelo de conteúdo de site
  (`lib/propostas/modelos/catalogo-base.ts`, 8 modelos);
- um único visual de PDF (`lib/propostas/documento/pdf-do-documento.tsx`).

Ele quer:

- montar o documento com as seções que escolher;
- parcelar o pagamento numa tabela de verdade;
- tirar a MESMA proposta como contrato;
- escolher entre vários visuais de PDF, inspirados nas imagens de
  `modelo proposta/` (01 a 07).

## Objetivos

1. **Parcelamento.** Em "Condições de pagamento", um interruptor "Parcelar".
   - Ligado, ele pede:
     - quantidade de parcelas;
     - data do 1º vencimento;
     - forma de pagamento (Boleto, Pix, Cartão, Transferência, Dinheiro e Outro;
       a lista é decisão do builder);
     - observação.
   - Ao confirmar, o sistema gera as linhas **mês a mês**:
     - o vencimento cai no mesmo dia nos meses seguintes. Se o mês não tiver esse
       dia, vale o último dia do mês;
     - o valor é o total dividido pela quantidade, e o resto em centavos vai na
       1ª parcela.
   - Cada linha (vencimento, valor, forma, observação) continua editável depois de
     gerada.
   - O texto livre de condições continua existindo.
2. **Seções livres.** Um painel lateral no editor lista as 17 seções-padrão e mais
   **OBSERVAÇÕES**.
   - As 17 seções-padrão: Resumo da proposta, Contexto, Objetivos, Solução, Escopo
     funcional, Escopo técnico, Premissas, Limitações, Testes, Etapas do projeto,
     Prazo, Investimento, O que está incluído, O que não está incluído,
     Responsabilidades do cliente, Garantia e suporte, Condições comerciais.
   - Há também "Seção personalizada", em que o título é livre.
   - O usuário pode adicionar, remover e reordenar as seções. Nada é fixo.
   - **No contrato, as cláusulas são essas mesmas seções**, adicionadas pelo painel.
     No PDF de contrato elas saem numeradas (1., 2., 3.…).
3. **Conferir antes de salvar.** No formulário, a tabela de parcelas aparece com:
   - a soma das parcelas;
   - um **aviso** quando a soma difere do total da proposta. É só aviso, não
     bloqueia.

   A mesma tabela aparece em "Ver como cliente" e no PDF.
4. **Proposta ou contrato.** A proposta tem um campo "Tipo do documento", com os
   valores Proposta e Contrato.
   - Escolhido Contrato, aparecem os campos:
     - **Contratante:** nome/razão social, CNPJ/CPF, endereço, cidade/UF, CEP,
       telefone e e-mail. Vem pré-preenchido com o contato do negócio (nome,
       telefone, e-mail) e é editável.
     - **Contratado:** razão social, CNPJ, endereço e telefone. Vem
       pré-preenchido com `organizations.legal_name` e `organizations.cnpj`, e é
       editável.
     - **Data de início e de término.**
   - O PDF de contrato tem, além disso:
     - o título "CONTRATO Nº <numero>";
     - o bloco das partes;
     - as cláusulas numeradas;
     - a cidade e a data;
     - dois espaços de assinatura (Contratante e Contratado).
5. **Visuais de PDF.** O usuário escolhe um visual por proposta, e qualquer visual
   serve para os dois tipos. Os 5 visuais, inspirados nas imagens:
   - `classico` (01): cabeçalho com o logo, tabela de itens com bordas e faixa
     preta de total, rodapé escuro;
   - `moderno` (02): faixas arredondadas no topo e no rodapé, blocos
     Investimento/Forma de pagamento lado a lado;
   - `corporativo` (03): barra de cor no topo, bloco assunto/cliente com linhas
     finas e seções com título colorido sublinhado;
   - `elegante` (04): bloco escuro com o nome da empresa, títulos em caixa alta
     condensada e valor alinhado à direita de cada item;
   - `contrato_verde` (05/06/07): faixa curva no topo, etiquetas sólidas para
     Contratante/Contratado, títulos de cláusula com ícone e faixa no rodapé.

   Todos mostram o logo e o nome da organização (`marcaDaOrganizacaoParaPdf`).
   O padrão é `padrao`, o visual de hoje (ver Decisões).

## Fora do escopo (não fazer agora)

- **Link público** para o cliente abrir ou aceitar no navegador. O dono adiou;
  o envio continua sendo o PDF anexado no WhatsApp.
- Assinatura eletrônica.
- Cobrança automática das parcelas (boleto/Pix gerado).
- Editor visual de modelos de PDF.

## Anti-objetivos

- Quebrar as propostas que já existem. Uma proposta sem os campos novos tem de
  abrir, gerar PDF e ser enviada exatamente como hoje (tipo Proposta, visual
  `padrao`, seções do modelo de conteúdo).
- Duplicar a fonte de verdade. Itens, total e parcelas moram só na proposta.
- Pôr no PDF marca da instalação ou do revendedor. Só a da organização, mesma
  regra de `marca-da-organizacao-para-pdf.ts`.

## Restrições (doutrina do repo)

- **Schema:**
  - migration `supabase/migrations/<ts>_9125_proposta_parcelas_secoes_contrato.sql`,
    com `-- manifest:`, idempotente (`add column if not exists`), e apêndice
    idempotente no `supabase/baseline.sql`;
  - o dono roda o SQL no Studio.
- **Colunas novas em `crm_proposals`:**
  - `tipo_documento text not null default 'proposta'`, com CHECK
    `in ('proposta','contrato')`;
  - `visual_slug text not null default 'padrao'`, sem CHECK: o vocabulário é
    aberto e vive no TS, para dar para acrescentar visual sem migration;
  - `parcelas jsonb not null default '[]'`;
  - `secoes jsonb`, nula. Nula quer dizer "usa as seções do modelo de conteúdo,
    como hoje";
  - `contrato jsonb`, nula, com as partes e as datas.
- **Validação:** os jsonb são validados por Zod na rota PATCH
  `app/api/v1/proposals/[id]/route.ts`, com teto de 60 parcelas e 40 seções.
  O leitor tolera lixo, no padrão de `lerSecoesEditadas`.
- **Permissões:** a edição continua só em rascunho, com as mesmas permissões, a
  mesma `revision` e `requireSupportWrite` da rota atual. A auditoria é a mesma
  do PATCH atual.
- **Dinheiro:** `valor_cents` inteiro, em BRL.
- **Datas:** ISO `YYYY-MM-DD`.
- **Revisão (versão 2):** ao revisar uma proposta (`revise`), os campos novos são
  copiados para a versão nova.
- **i18n:** os rótulos novos entram em `lib/i18n/dicionario.ts` (es).
- **Prova pela tela:** a doutrina pede (DoD 12). Esta máquina não roda o browser
  de teste, e isso deve ser dito ao dono.

## Abordagens consideradas

- **A — Tudo dentro da proposta (ESCOLHIDA).** Colunas novas em `crm_proposals`
  e PDF com vários visuais lendo os mesmos dados. Uma fonte só. Numeração,
  versão, envio no WhatsApp e cron de vencimento ficam como estão.
- **B — Contrato como entidade separada, gerada da proposta aceita.** Separa
  bem, mas duplica itens, parcelas e seções, e uma correção num documento não
  chega ao outro. Recusada.

## Seções: como convivem com o modelo de conteúdo

- **`secoes` nula:** comportamento atual, com as seções do modelo e as edições
  em `secoes_editadas`.
- **Primeira mexida no painel** (adicionar, remover ou reordenar): o editor
  copia as seções atuais renderizadas para `secoes`, como
  `[{id, titulo, texto}]`. A partir daí `secoes` é a fonte, e
  `secoes_editadas` deixa de ser lida para essa proposta.
- **Texto inicial de uma seção adicionada pelo painel:** o corpo da seção com o
  mesmo título no modelo de conteúdo, se existir; senão, vazio. OBSERVAÇÕES e
  as personalizadas começam vazias.
- **Prontidão para enviar** (`prontidao-da-proposta.ts`): pendências `{{…}}`
  continuam sendo detectadas no texto das seções.

## Decisões do designer (revisão do builder)

1. **O visual de hoje continua existindo.** Ele vira o visual `padrao`
   ("Padrão (atual)").
   - O default da coluna é `'padrao'`, para propostas antigas e novas. O usuário
     escolhe outro visual se quiser. Assim nenhuma proposta existente muda de
     cara.
   - Os 5 visuais novos são opções a mais.
2. **Número do contrato.** O contrato usa o MESMO número e a mesma versão da
   proposta (`numero`/`ano`/`versao`) e imprime "CONTRATO Nº <numero>". Não há
   numeração separada nem contador novo.
3. **Trocar para Contrato.** Ao escolher Contrato com `secoes` nula, o editor
   copia as seções atuais para `secoes`, igual à primeira mexida no painel. Elas
   viram as cláusulas, numeradas no PDF, e o usuário adiciona ou remove pelo
   painel.
4. **Partes do contrato são uma cópia salva.**
   - **Quando são gravadas:** na troca para Contrato, `contrato` recebe o
     Contratante (nome, telefone e e-mail do contato do negócio) e o Contratado
     (`legal_name`, `cnpj` da organização). O endereço e o telefone do
     Contratado começam vazios, porque a organização não guarda esses dados.
   - **Edição:** tudo é editável.
   - **Por que é cópia:** o contrato é um documento, e o que foi enviado não pode
     mudar depois porque alguém editou o contato.
   - **Revisão:** a versão nova copia o `contrato`.
5. **Mesmo ciclo de vida da proposta:** envio pelo WhatsApp, aceita/recusa,
   vencimento por `valid_until` e prontidão. A única diferença é a prontidão do
   contrato, que exige o **nome e o CNPJ/CPF do Contratante** e o **nome do
   Contratado**. Sem eles, o envio fica desligado com o motivo.
6. **Um só editor de texto.** O editor de seções que já existe passa a gravar em
   `secoes` quando `secoes` não é nula. O painel lateral só adiciona, remove e
   reordena. A trava de concorrência é a mesma `revision` do PATCH.

## O que fica com o builder

- O desenho exato de cada visual (tipografia, cores padrão de cada um, ícones),
  desde que fiel ao espírito da imagem e legível em A4.
- Onde fica o painel lateral no editor (`app/app/proposals/[id]/_client.tsx`),
  e se a "Nova proposta" (`novo/_client.tsx`) já pede tipo e parcelamento ou só
  o editor. Pedido do dono: o parcelamento aparece em "Condições de pagamento"
  na Nova proposta.
- Reordenar seções por botões ↑/↓ ou por arrastar.
