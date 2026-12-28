---
impacto: capacidade_nova
secao: adicionado
titulo: O agente do sistema pode lançar em um produto padrão o item que não existe no catálogo
---

No agente do sistema (tipo padrão) com «Preencher produtos e serviços» ligado,
o item pedido pelo lead que não tinha equivalente no catálogo era descartado —
e o preço sumia junto. Agora, logo abaixo desse interruptor, o campo «Quando
não identificar o produto, lançar em:» deixa escolher um produto ativo do
catálogo para receber esses itens. O padrão continua «Nenhum (ignorar o
item)», que se comporta como antes.

Com um produto escolhido, os itens sem equivalente do mesmo turno viram uma
única linha nesse produto, com o preço somado (quantidade × preço de cada um),
e os nomes originais ficam numa nota do negócio. Item que existe no catálogo
continua indo para o produto certo. Se o produto padrão for desativado ou
apagado depois, o agente volta a ignorar esses itens, sem erro. O valor do
negócio segue a regra de hoje: só é atualizado quando está vazio ou ainda é o
total anterior dos itens.
