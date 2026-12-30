# Mensagem agendada na conversa do Inbox — design

Data: 2026-12-30 · Destino: **núcleo** (envio pela mesma porta de saída do Inbox;
sem ninguém agendar, nada muda — mas é recurso de atendimento comum, não de nicho).

## O que a pessoa vê

- Botão **"Agendar mensagem"** na barra da conversa, ao lado de "Lembrar".
- Popup: Tipo (**Mensagem** livre ou **Resposta rápida** — escolhe uma salva e pode
  editar), Mensagem (até 1000 caracteres, com contador), **Data e hora de envio**
  (tem de ser futura; aviso — não bloqueio — se cair fora da janela de disparo do
  canal), **Arquivo (opcional)** (imagem/pdf/áudio/documento; sobe ANTES pelo mesmo
  `POST /conversations/[id]/media` do envio normal, mesmo limite), botão
  **"Agendar mensagem"**.
- Abaixo, **"Mensagens agendadas"** desta conversa: texto, data/hora no fuso da
  organização, "Ver anexo" (URL assinada), status (agendada / enviada / falhou /
  cancelada) e lixeira para cancelar enquanto `agendada`.

## Dados

Tabela `scheduled_messages` (migration 9144 + apêndice no baseline): org (FK
cascade), conversa, contato, `created_by`, `body`, anexo (`attachment_path`,
`attachment_mime`, `attachment_name`, `attachment_size_bytes`), `send_at`,
`status` (`text` + check: `scheduled|sending|sent|failed|cancelled`), `error`,
`sent_message_id`, `attempted_at`, `cancelled_at`, timestamps. RLS
`tenant_isolation_scheduled_messages_all` por `fn_user_org_ids()`; índice parcial
`(send_at) where status='scheduled'` para a varredura. Nenhuma função nova.

`agent_inbox_items.kind` ganha `scheduled_message_failed` (lista completa).

## API

- `GET  /api/v1/conversations/[id]/scheduled-messages[?janela_em=ISO]` — lista; com
  `janela_em`, `meta.fora_da_janela` diz se o instante cai fora da janela do canal
  (`knobsDoCanal` + `janelaDeEnvioAberta`, a mesma régua do disparo).
- `POST /api/v1/conversations/[id]/scheduled-messages` — agent+, Zod, org da sessão,
  `requireSupportWrite` antes do efeito, `Idempotency-Key` opcional
  (`lib/api/idempotency.ts`), audita `scheduled_message.created`.
- `DELETE /api/v1/scheduled-messages/[id]` — cancela (CAS `status='scheduled'`),
  audita `scheduled_message.cancelled`.
- `GET /api/v1/scheduled-messages/[id]/attachment` — URL assinada do anexo.

## Envio

Cron `scheduled-messages` (1×/min no `scheduler`): pula org parada
(`idsDeOrgsParadas`), lê as vencidas, **reivindica cada linha por CAS**
(`update ... set status='sending' where id=? and status='scheduled'`) — uma linha sai
no máximo uma vez. Envia por `sendMessageHandler` (a mesma porta do Inbox) com
`actor = { type: "user", id: created_by }`, depois de `espacarEnvio` (ritmo anti-ban
do canal). **Se o cliente respondeu antes, envia mesmo assim** (decisão do dono).
Contato bloqueado/opt-out/pessoal → a porta recusa → `failed` com o motivo.
Falha → `failed` + aviso `scheduled_message_failed` na Central, **sem retentativa**.
Audita `scheduled_message.sent_run` só quando a rodada enviou ou falhou alguma.

Fora da janela de disparo: a tela avisa ao agendar; o cron envia no horário
escolhido (quem agendou viu o aviso e decidiu).

## Laço de retorno

Falha → aviso na Central com a conversa de destino + status `falhou` com o motivo na
lista da conversa; a pessoa reagenda. Linha presa em `sending` (processo morreu no
meio) não é reenviada — envio em dobro é pior que não-envio (mesma regra do
`recover-stuck-messages`); limite conhecido.
