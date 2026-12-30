---
impacto: capacidade_nova
secao: adicionado
titulo: Agendar mensagem na conversa do Inbox
---

Na barra da conversa, ao lado de «Lembrar», o botão **Agendar mensagem** abre um
formulário: texto livre ou uma resposta rápida salva (que dá para editar), até
1000 caracteres, data e hora de envio e, se quiser, um arquivo (imagem, PDF,
áudio ou documento, com o mesmo limite do envio normal). Se o horário cair fora
da janela de disparo do canal, a tela avisa — a mensagem sai mesmo assim no
horário escolhido.

Abaixo do formulário aparecem as mensagens agendadas da conversa, com data e hora
no fuso da organização, o anexo, o status (agendada, enviada, falhou, cancelada)
e a lixeira para cancelar enquanto ainda não saiu.

A mensagem sai no horário mesmo que o cliente tenha respondido antes, em nome de
quem agendou e pelo mesmo caminho de uma mensagem digitada — bloqueio, opt-out,
ritmo anti-banimento e o canal (WAHA, API oficial, Evolution) valem igual. Se não
sair, ela fica como «falhou» com o motivo e abre um aviso na Central; nada é
reenviado sozinho.

O envio é de um cron novo, `scheduled-messages`, que o `scheduler` chama a cada
minuto: quem atualiza pelo `update.sh` recebe a tabela pela migration 9144
(aplicada pelo baseline) e o agendamento com a imagem nova, sem editar arquivo.
