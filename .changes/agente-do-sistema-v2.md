---
impacto: capacidade_nova
secao: adicionado
titulo: Agente do sistema v2 — escolha de modelo e chave, leitura guiada de foto e documento e avaliação do atendimento
---

O agente do sistema (a IA que opera o CRM sem nunca falar com o cliente) ganhou
três coisas, todas em **IA › Agentes do sistema**:

- **Empresa, modelo e chave.** O agente escolhe a credencial e o modelo como o
  agente de atendimento; «Padrão da organização» continua valendo e a tela
  abre sem campo em branco.
- **Leitura guiada de foto e documento.** Para cada tipo (foto, PDF) o dono
  liga a leitura, escreve a instrução, sobe um exemplo (até 10 MB) e diz **de
  quem ler**: só da equipe, só do lead ou de ambos. Arquivo de quem não foi
  escolhido não é lido, e o agente que não aceita arquivo da equipe não acorda
  com mensagem enviada por ela.
- **Avaliação do atendimento.** Com a permissão «Avaliar atendimento», o agente
  lê a conversa parada há mais de N horas (de 30 minutos a 168 horas, padrão 2
  horas), dá uma nota de 0 a 10 e deixa o comentário (o que foi bem / o que
  melhorar) como nota na linha do tempo do lead. A conversa só é avaliada de
  novo depois de mensagem nova, e a avaliação conta no limite diário do agente.
  Um cron novo (`avaliar-atendimento`, a cada 10 minutos) faz o trabalho — até
  5 conversas por agente por rodada.

Migration 9133 (colunas novas com padrão): quem atualiza não precisa editar
nada à mão; sem a migration, a tela e o cron seguem funcionando sem as novidades.
