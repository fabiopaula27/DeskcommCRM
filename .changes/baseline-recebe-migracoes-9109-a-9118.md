---
impacto: nada_mudou
secao: corrigido
titulo: A atualização passa a instalar o banco de produtos no negócio, relatórios, anotações do lead, Messenger/Instagram e logo do login
---

As mudanças de banco das migrations 9109 a 9118 existiam só na cadeia de
migrations e não no `baseline.sql`, que é o que o `install.sh` e o `update.sh`
aplicam. Uma instalação nova ou atualizada abria a tela de Produtos com o erro
`column catalog_products.tipo_de_preco does not exist`, e os relatórios, as
anotações do lead, o canal Messenger/Instagram direto e o logo exclusivo do
login não tinham as tabelas, colunas e funções de que dependem.

Agora o baseline traz tudo isso, de forma idempotente: o `update.sh` acrescenta
o que falta sem tocar nos dados existentes, e reaplicar não gera erro. Números
de WhatsApp já conectados não mudam; só os conectados depois da atualização
nascem com janela de 24 h, sem aquecimento e com limite diário de 5000
mensagens (migration 9109).
