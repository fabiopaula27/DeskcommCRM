# Alerta de lead sem resposta (+ resposta única da IA)

## Por quê

O lead responde, o atendente responsável não retorna e ninguém percebe. O dono quer:
1. avisar o responsável no WhatsApp dele quando passar um prazo configurado;
2. opcionalmente, deixar a IA responder o lead UMA vez nesse momento, sem tirar a conversa do
   atendente.

## Objetivos

1. **Configuração** em Configurações › Distribuição de atendimento (mesma tela dos prazos de
   devolução), bloco "Lead sem resposta":
   - ligar/desligar;
   - prazo em minutos (mín. 5, máx. 1440);
   - mensagem do alerta com marcadores `{atendente}`, `{cliente}`, `{minutos}`, `{link}`
     (vazio → texto padrão);
   - opção "A IA responde o lead uma vez quando o prazo passar" (desligada por padrão).
2. **Quando conta:** a conversa tem responsável humano (`assigned_to_user_id`), a ÚLTIMA mensagem
   é do lead (inbound) e não houve resposta humana (inbox ou celular) nem da IA desde ela.
   Passado o prazo desde essa mensagem → dispara.
3. **Alerta:** WhatsApp para `user_organizations.whatsapp_e164` do responsável, pela mesma
   conexão do Aviso de agendamento (`config_aviso_de_agendamento.channel_session_id`). Sem
   número do responsável ou sem conexão configurada: não envia e registra o motivo (visível na
   tela do bloco, "último alerta não enviado: …").
4. **Resposta única da IA (opção ligada):** no mesmo disparo, o agente de IA publicado do número da
   conversa roda UM turno e responde o lead lendo o histórico. A conversa continua com o
   atendente: não muda dono, não sai do silêncio, não cancela nada do atendente.
5. **Uma vez por espera:** alerta e resposta saem uma só vez por mensagem do lead sem retorno. Nova
   mensagem do lead depois disso abre uma nova espera.

## Fora

- Não muda a "devolução ao agente de IA" nem a "devolução à fila" existentes.
- Não avisa por e-mail/push; só WhatsApp.
- Conversa sem responsável humano (fila, ou com a IA) não entra.

## Anti-objetivos

- A IA tomar a conversa do atendente (mudar dono, liberar o bot).
- Duas respostas da IA na mesma espera, ou alerta em loop a cada rodada do cron.
- Enviar fora da janela de envio do canal ou para quem pediu para sair (STOP).
- Na resposta única, a IA mover lead, trocar responsável, abrir/fechar caso ou agendar.

## Abordagens

- **A — Um turno do agente do número, forçado e restrito (escolhida).** Resposta com prompt, base
  de conhecimento e histórico do agente.
- B — Resposta curta de espera, sem agente. Rejeitada: não conhece o negócio, responde vazio.

## Como (decidido)

- **Detecção:** cron novo `app/api/v1/cron/lead-sem-resposta` (agendado no `scheduler` como os
  irmãos, ex.: `handoff-devolucao`), que varre por organização com o bloco ligado. Regra pura
  testável em `lib/escalacao/lead-sem-resposta.ts` (quem vence, quem fica de fora). Audita só
  quando houve efeito (doutrina do cron).
- **Marca da espera:** `conversations.metadata.lead_sem_resposta = { mensagem_id, alertado_em,
  ia_respondeu_em }` — a mesma mensagem do lead nunca dispara duas vezes.
- **Configuração:** `settings.routing` da organização (`lib/schemas/routing.ts`), chaves
  `lead_sem_resposta_enabled`, `lead_sem_resposta_minutes`, `lead_sem_resposta_template`,
  `lead_sem_resposta_ia_responde`. Sem SQL de tabela nova.
- **Alerta:** envio pelo mesmo caminho dos avisos ao atendente (ritmo do canal, janela, registro).
- **Resposta única:** enfileira um `inbound_turn` com sinalizador `resposta_unica_de_cobertura`.
  O turno, só com esse sinalizador: ignora o portão "lead em handoff humano" UMA vez; roda sem as
  ferramentas que mudam o CRM ou a posse (mover etapa, atribuir, handoff, casos, agenda);
  respeita STOP e janela; não altera `bot_silenced_until` nem o responsável. Sem agente
  publicado no número → só o alerta, e o motivo fica registrado.
- **Registro:** atividade no lead ("Alerta de lead sem resposta enviado a {atendente}"; "IA
  respondeu enquanto aguardava {atendente}") e audit `routing.lead_sem_resposta`.

## Para o construtor

- Texto padrão do alerta e posição do bloco na tela.
- Se o link `{link}` aponta para a conversa no inbox (preferido).

## Decisões do builder check (chamadas minhas)

1. **Alerta e resposta são independentes.** Duas marcas (`alertado_em`, `ia_respondeu_em`); se
   o alerta não puder sair (sem número/conexão), a IA responde mesmo assim, e vice-versa. Cada
   uma é tentada uma vez por espera.
2. **Fora da janela de envio:** não marca; tenta de novo na próxima rodada do cron, quando a
   janela abrir. A ordem é reivindicar (marca condicional), enviar, confirmar; falha de envio
   libera a marca para a próxima rodada, até 3 tentativas.
3. **Âncora do prazo:** a PRIMEIRA mensagem do lead sem retorno desde a última resposta (humana ou
   da IA). Mensagens seguidas do lead não reiniciam o relógio. Uma resposta fecha a espera; a
   próxima mensagem do lead abre outra.
4. **Enfileiramento direto pelo cron** (não pelo drain/debounce). O sinalizador fura SÓ o portão
   "lead em handoff humano"; os demais portões continuam valendo (allowlist `ai_gate`, STOP,
   janela, canal ativo). Se algum deles barrar, a resposta não sai e o motivo é registrado.
5. **Fora do escopo:** conversa fechada/arquivada, grupo, contato bloqueado (`is_blocked`), canal
   arquivado ou parado.
6. **Ferramentas na resposta única: lista de PERMITIDAS** — só enviar a resposta e consultar
   (base de conhecimento, leitura do contato/lead). Ferramenta nova nunca entra sem ser
   acrescentada à lista.
