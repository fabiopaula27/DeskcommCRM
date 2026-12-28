---
impacto: capacidade_nova
secao: adicionado
titulo: Planos com cota mensal de tokens de IA, tokens extras e aviso de uso
---

Quem revende o sistema agora pode definir, em cada plano, uma cota mensal de
tokens de IA (em milhões, por exemplo 3 ou 2,5; vazio = sem limite). A cota
vale de verdade: quando a empresa usa a chave de IA da instalação e a cota
acaba, a chamada é recusada antes de sair para o provedor e a conversa passa
para a equipe, como já acontece com o teto de IA em dólar. Empresas que usam a
própria chave de IA não contam nem são bloqueadas, e plano sem cota continua
sem limite.

Na aba Clientes do painel admin, o dono da instalação pode creditar tokens
extras a uma empresa (aceita número negativo para estornar, com motivo
obrigatório e registro na auditoria). Os extras acumulam, não vencem e só são
gastos depois que a cota do plano acaba.

Em Plano e cobrança a empresa passa a ver uma barra com o uso do ciclo
(«1,2 mi de 3 mi tokens · renova em 12/01») e o saldo de tokens extras. Aos 80%
e aos 100% da cota abre-se um aviso na Central, uma vez por ciclo e por limiar,
e admin e gerente veem uma faixa no topo com o botão «Comprar mais tokens».

Para quem atualiza: a migration 9138 (já no `baseline.sql`) acrescenta a coluna
da cota no plano, a marca de origem da chamada de IA e as tabelas de créditos.
Nada muda para quem não preencher a cota de nenhum plano. O consumo anterior à
atualização não entra na conta: só conta o que for gravado a partir dela.
