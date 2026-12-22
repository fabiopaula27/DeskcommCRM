# Campos personalizados — tela própria no CRM

## Intenção
Um lugar só, fácil de achar (menu CRM, abaixo de Contatos), para criar, editar e
excluir campos personalizados de negócio e de contato sem entrar em Etapas do
funil.

## Decisões do usuário
- Item de menu "Campos personalizados" logo abaixo de Contatos.
- Botão "Criar novo campo" abre um popup com as mesmas opções do editor de
  campos do funil: nome, tipo (Texto curto, Texto longo, Número, Moeda (BRL),
  Data, Lista de uma escolha, Lista de várias escolhas, Lista pesquisável, Sim
  ou não, E-mail, Telefone, Link (URL), Arquivo), opções (tipos de lista),
  exigir o preenchimento (etapas + ao ganhar / ao perder), mostrar só quando.
- "Este campo pertence a": Negócio, Contato e a opção nova **Ambos**.
- **Escolha do funil no popup**; as etapas de "Exigir o preenchimento" são as do
  funil escolhido.

## Abordagens
- **A (escolhida):** a página lê e grava `crm_pipelines.settings.fields` pela
  mesma rota que a tela de Etapas do funil usa. Sem migration, sem SQL; as duas
  telas mostram sempre a mesma coisa.
- B (descartada): cadastro de campos fora do funil, global — exigiria migration
  e migração de dados, e contraria a escolha "por funil".

## Como funciona
- Lista: todos os campos de todos os funis (nome, tipo, funil, pertence a), com
  filtro por funil. Um par negócio+contato com a mesma chave no mesmo funil
  aparece como UMA linha "Ambos".
- "Ambos" grava duas definições no funil, mesma chave e mesmas opções, uma sem
  `escopo` (negócio) e outra `escopo: "contato"`. Valores continuam separados
  (`crm_leads.custom_fields` e `contacts.custom_fields`).
- Editar um "Ambos" altera as duas definições juntas. Trocar o "pertence a"
  acrescenta ou retira a definição correspondente.
- Excluir tira a definição (ou o par) do funil; valores já gravados ficam.
- Validação: chave única por escopo dentro do funil; teto de 50 campos de
  negócio por funil (o mesmo do schema); só quem já pode editar funil (mesma
  rota e mesmo papel).

## Fora do escopo
- Campos globais (todos os funis); mudar a tela de Etapas do funil.

## Calls do construtor (minhas)
- Chave gerada do nome (slug), editável só na criação.
- Porta de navegação em `lib/navigation/catalogo.ts`; textos com `t()` e
  entrada em espanhol no dicionário.
