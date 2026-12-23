---
impacto: capacidade_nova
secao: adicionado
titulo: Relatório de atendimento — celular, estrelas e avaliação de conversas anteriores
---

O **Relatório de atendimento** e o agente de atendimento ganham:

- **respostas do celular contam**: mensagem enviada pelo WhatsApp do celular,
  sem atendente no sistema, entra nos totais e na primeira resposta da equipe,
  e aparece numa linha própria, "Celular (sem atendente)" — nunca soma para
  nenhum atendente;
- **qualidade em estrelas**: a nota média do agente de atendimento aparece de
  0 a 5 estrelas, no painel e por atendente; sem agente de atendimento ligado,
  o cartão avisa como ativar;
- **conversas anteriores**: na tela do agente, "Avaliar conversas dos últimos N
  dias" (7 a 90) e o botão **Avaliar conversas antigas agora**, que mostra
  quantas conversas há e quantas cabem hoje antes de confirmar. Tudo respeita o
  limite diário; o resto segue nos próximos dias.

O período padrão de busca do agente passou de 7 para 30 dias: depois de
atualizar, ele passa a olhar conversas mais antigas (sempre dentro do limite
diário). As notas agora são datadas pela conversa avaliada, não pelo dia da
avaliação.

Migration 9137 (funções do relatório e coluna nova): quem atualiza não precisa
editar nada à mão.
