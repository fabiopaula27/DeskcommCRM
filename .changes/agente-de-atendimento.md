---
impacto: capacidade_nova
secao: adicionado
titulo: Agente de atendimento — a IA avalia como a equipe atende e vende
---

Em **IA › Agentes do sistema** o agente ganhou o tipo **Agente de atendimento**
(o **Agente padrão** segue igual). Ele nunca fala com o cliente nem altera o
lead: lê as conversas paradas há algumas horas (padrão 2) nos funis escolhidos
e dá nota de 0 a 100, com:

- perfis **Atendimento ao cliente** e **Comercial e vendas**, com critérios e
  pesos editáveis (cada perfil soma 100);
- classificação de Excelente a Crítico, pontos positivos e negativos,
  recomendações e trechos reais da conversa como prova;
- tempos de resposta medidos pelos horários das mensagens;
- aviso na Central quando há falha grave ou nota abaixo do mínimo (padrão 60).

A avaliação aparece na conversa, no negócio e na aba **Avaliações** do agente.
Conversa já avaliada só é reavaliada com mensagem nova; organização parada não
é avaliada; a IA não tenta indefinidamente quando falha.

Migration 9135 (colunas e tabela novas com padrão): quem atualiza não precisa
editar nada à mão; sem a migration, o agente padrão segue funcionando.
