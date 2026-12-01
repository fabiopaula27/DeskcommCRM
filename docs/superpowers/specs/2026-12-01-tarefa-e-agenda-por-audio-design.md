# Tarefa e agendamento por áudio na ficha do contato — design

## Intenção
Na aba Anotações da ficha do contato, a pessoa cria uma **tarefa** ou um
**agendamento** falando: grava o áudio, a IA transcreve e PREENCHE o formulário
(título, data, hora, e no agendamento se é presencial ou online). A pessoa
confere e salva. Nada é salvo sem essa conferência.

## Decidido pelo usuário
- Tarefa por áudio no formulário "Nova tarefa".
- Botão "Agendar" na ficha, com preenchimento manual ou por áudio; o áudio diz
  se é reunião presencial ou online.
- Opção B: a IA preenche os campos (não só transcreve).

## Abordagens
1. **(escolhida)** Uma rota "áudio → campos": transcreve com a escada de
   transcrição da organização (a mesma das anotações) e extrai os campos com
   o modelo da organização (ponto `draft_suggestion`), devolvendo um rascunho
   que só PREENCHE o formulário existente.
2. Só transcrever para o campo de texto — rejeitada pelo usuário (opção A).
3. Agente de IA que cria direto — rejeitada: salvaria sem conferência.

## Como (chamadas minhas, corrigíveis)
- **Rota** `POST /api/v1/contacts/[id]/rascunho-por-audio` (agent+), multipart
  `audio` + `tipo: "tarefa" | "agendamento"`. Devolve `{ transcricao, campos }`.
  Datas relativas ("amanhã às 15h", "sexta") resolvidas no FUSO DA EMPRESA a
  partir de agora. Sem IA configurada: devolve só a transcrição, com aviso.
- **Tarefa:** botão "🎤 Ditar tarefa" dentro de "Nova tarefa"; preenche O que
  precisa ser feito, Detalhes, Prazo, Horário e Prioridade.
- **Agendar:** botão "Agendar" ao lado de "Nova tarefa". Diálogo simples:
  Serviço (os tipos de agenda da empresa, cada um marcado Presencial ou Online
  pelo tipo de local), Data, Hora, Duração (padrão do serviço), Responsável,
  Observação, + "🎤 Ditar agendamento". O áudio escolhe o serviço do tipo dito
  (presencial ↔ `in_person`; online ↔ `video_link`/`google_meet`/`whatsapp`/
  `phone`); com mais de um do mesmo tipo, o de nome mais parecido com o que foi
  dito; sem nenhum, avisa e deixa escolher. Salva pela rota de agenda que já
  existe (`POST /api/v1/agenda/agendamentos`), que confere conflito de horário;
  online com Google Agenda conectado gera o Meet como hoje.
- A transcrição fica visível no diálogo, para a pessoa conferir o que a IA ouviu.

## Fora
Criar sem conferência; reagendar/cancelar por áudio; serviços novos.
