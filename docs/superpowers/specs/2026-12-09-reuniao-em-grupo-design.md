# Reunião em grupo, telefone do atendente e aviso ao atendente — design

Data: 2026-12-09 · Status: aprovado em conversa, aguardando revisão do documento

## Por quê

Hoje o Novo agendamento (Agenda) aceita **um** contato e um e-mail de convidado avulso. A
operação marca reuniões com vários clientes e com membros da equipe, e quer que todos
recebam o convite do Google, que cada cliente receba lembrete/Meet pelo WhatsApp e que o
atendente envolvido seja avisado pelo WhatsApp quando a reunião é marcada, remarcada ou
cancelada.

## Objetivos

1. **Reunião em grupo** no Novo agendamento: além do contato principal, adicionar
   (opcional) **contatos extras** e **usuários da equipe**.
   - Todos os contatos (principal + extras): convite do Google por e-mail, lembrete por
     WhatsApp, link do Meet e registro no histórico de cada um.
   - Usuários: convite do Google por e-mail (e-mail vem do cadastro do usuário) e aviso
     de atendente (objetivo 3).
2. **Telefone WhatsApp por atendente** em Equipe › Atendimento (uma coluna editável por
   membro).
3. **Bloco "Aviso de mensagem atendente"** na tela Aviso de agendamento, igual em estilo ao
   bloco existente: interruptor + mensagem personalizada. Ligado, manda WhatsApp **apenas
   aos usuários adicionados naquele agendamento**, quando ele é **criado, remarcado ou
   cancelado**.

## Não-objetivos

- Lembrete antes da reunião para atendentes (fica para depois).
- Mudar o motor de agendamento de "serviço em grupo" (`fn_calendar_service_book_group`) —
  ele agrupa *nomes sob um mesmo contato*, outro caso.
- Grupo criado pelo agente de IA ou pelo MCP: só pela tela neste primeiro passo.
- Editar a composição do grupo depois de criado (adicionar/remover participante numa
  reunião existente): fora; para mudar, cancela e marca de novo. *Chamada minha.*

## Anti-objetivos

- Convite do Google duplicado (um evento por contato) — o grupo tem **um** evento.
- Lembrete/Meet em dobro ou faltando para algum contato.
- Aviso de atendente saindo das 22h às 7h (respeita a mesma janela do Aviso de agendamento).
- Telefone do atendente editável por quem não é admin.

## Abordagens consideradas

- **A (escolhida, versão corrigida): um agendamento por contato, ligados por um grupo.**
  Cada contato vira uma linha em `calendar_appointments`; todas compartilham um
  `meeting_group_id`. Lembrete, Meet e histórico já funcionam por linha — zero código novo
  de envio ao cliente. Só a linha **principal** publica no Google, com todos como
  convidados; as extras não publicam.
- **B: tabela de participantes presa a um agendamento.** Independente, mas exigiria
  reescrever lembrete/Meet/histórico para iterar participantes — risco alto na parte que
  manda mensagem a cliente. Rejeitada.
- **Motor de serviço em grupo existente.** Investigado e descartado: agrupa nomes de um
  único contato, exige tipo "serviço", e o Google sai de uma única linha.

## Como (decidido)

### Dados (migration versionada + apêndice idempotente no `baseline.sql`)

- `calendar_meeting_groups` (`id`, `organization_id` FK cascade, `primary_appointment_id`,
  `created_by_user_id`, `created_at`). RLS `tenant_isolation_calendar_meeting_groups_all`.
- `calendar_appointments.meeting_group_id uuid null` FK → `calendar_meeting_groups`.
  Linhas extras: `google_publication` desligada (não entram em `needs_google_push`).
- `calendar_meeting_group_users` (`organization_id`, `group_id`, `user_id` FK, unique
  `(group_id, user_id)`), RLS idem. Usuário precisa ser membro ativo da org.
- `user_organizations.whatsapp_phone text null` (E.164, validado por Zod; check de formato
  leve no banco). Escrita só por admin.
- Config do aviso: `organizations.settings.agenda.aviso_atendente = { enabled, template }`
  (ausente = desligado), seguindo o padrão das outras chaves de settings da org.

### Criar (API `POST /api/v1/agenda/agendamentos`)

- Body ganha `extra_contact_ids: uuid[]` (máx. 20, sem repetir o principal) e
  `team_user_ids: uuid[]` (máx. 20). Zod; org vem da sessão, nunca do body.
- Com algum dos dois preenchido: cria o grupo, a linha principal e uma linha por contato
  extra (mesmo horário, tipo, título, endereço, observação), numa transação (função SQL
  `security definer` com `revoke … from public, anon`). Sem nenhum: fluxo atual intacto.
- Audit `agenda.grupo_criado`. Emite `event_log` por linha como hoje; mais um evento
  `agenda.grupo_alterado` (acao: criado) para o aviso de atendente.

### Google

- Ao publicar a linha principal de um grupo, `participantesDoAgendamento` recebe a lista
  completa: e-mail de cada contato (ficha) + e-mail de cada usuário (auth) + o
  `guest_email` avulso, deduplicado (a função já deduplica). Contato sem e-mail é pulado.
- Destino/conexão continuam os do responsável (`owner_user_id`), como hoje.

### Remarcar / cancelar

- Fazer em qualquer linha do grupo aplica a todas (mesma transação) e reenvia o evento
  principal ao Google. Emite `agenda.grupo_alterado` (acao: remarcado | cancelado) uma vez.

### Aviso de mensagem atendente

- Handler do `event_log` para `agenda.grupo_alterado` (registrado em
  `lib/event-log/register-handlers.ts`, e adicionado à lista de
  `tests/unit/dispatcher-org-parada.test.ts`).
- Só envia se `aviso_atendente.enabled`. Destinatários: usuários do grupo com
  `whatsapp_phone`; quem não tem é registrado no resultado como pulado, sem erro.
- Envia pela **mesma conexão** do Aviso de agendamento; sem conexão configurada, não envia
  e registra o motivo. Respeita a janela 22h–7h (adia para 7h, como o aviso existente).
- Marcadores do template (chamada minha): `{atendente}`, `{cliente}` (principal),
  `{participantes}`, `{servico}`, `{data}`, `{hora}`, `{acao}` (marcado/remarcado/cancelado).
  Template vazio usa um texto padrão.
- Idempotente por `(group_id, acao, revisão)` para não duplicar em reprocessamento.

### Telas

- **Novo agendamento**: abaixo de "Quem será atendido", seção "Participantes (opcional)"
  com "+ Contato" (busca de contatos) e "+ Usuário da equipe" (membros ativos). Chips com
  nome e e-mail; aviso amarelo "sem e-mail — não receberá convite" em contato sem e-mail.
- **Detalhe do agendamento**: lista os participantes do grupo.
- **Equipe › Atendimento**: coluna "WhatsApp" editável por admin.
- **Aviso de agendamento**: novo bloco "Aviso de mensagem atendente" (interruptor, campo de
  mensagem com os marcadores listados, Salvar e "Enviar teste" para o próprio usuário).

## Restrições

- Multi-tenancy: toda tabela nova com `organization_id` + RLS; admin client filtra org.
- `requireSupportWrite` em todo handler mutante novo; audit em toda mutação.
- Migration com `-- manifest:` + apêndice no `baseline.sql`; SQL rodado à mão no Studio
  (Supabase self-hosted em Easypanel).
- Sem `console.log`; textos da UI em pt-BR com entradas no dicionário es/en.

## Deixado para quem constrói

- Nome exato das funções SQL e dos arquivos.
- Como marcar "não publica" nas linhas extras com o menor desvio da coluna gerada
  `needs_google_push`.
- Layout fino dos chips e da coluna de telefone.

## Ordem de entrega

2 (telefone) → 1 (grupo + Google + remarcar/cancelar) → 3 (aviso de atendente).
