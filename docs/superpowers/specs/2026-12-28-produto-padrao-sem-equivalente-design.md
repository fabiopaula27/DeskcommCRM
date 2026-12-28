# Produto padrão quando o agente não identifica o produto

## Por quê
No agente do sistema (tipo padrão) com "Preencher produtos e serviços" ligado, item pedido pelo lead
que não tem equivalente no catálogo é descartado (ex.: lead pede orçamento de espelho, não há
"espelho" no catálogo) — e o preço some. O usuário quer escolher um produto do catálogo para
receber esses itens.

## Decidido com o usuário
- Novo seletor logo abaixo do toggle "Preencher produtos e serviços": "Quando não identificar o
  produto, lançar em:" com "Nenhum (ignorar o item)" (padrão; comportamento de hoje) + produtos
  ATIVOS do catálogo da organização.
- Guardado no jsonb `permissions` do agente como `produtos_padrao_id: uuid | null` (sem migration).
- Item com equivalente no catálogo continua no produto certo. Só os sem equivalente vão para o padrão,
  com o preço vindo da conversa/documento.
- Vários sem equivalente no mesmo turno = UMA linha no produto padrão, preço = soma (qtd × preço).
- Os nomes originais (ex.: "espelho", "moldura") ficam numa nota do negócio.
- Produto padrão desativado/apagado depois: o agente volta a ignorar esses itens, sem erro.
- Valor do negócio: mesma regra de hoje (value_cents só se nulo/0 ou igual ao total anterior).

## Fora
Sem migration, sem mudança no agente de atendimento, sem reprocessar negócios antigos sozinho
(o botão "Verificar negócios anteriores" já existente usa a mesma ação).
