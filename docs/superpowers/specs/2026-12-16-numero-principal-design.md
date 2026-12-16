# Número principal: os serviços não perdem o WhatsApp ao reconectar

## Por quê

Ao desconectar um número e conectar de novo, a agenda, os avisos, as automações, as
campanhas e os agentes perdem o número e precisam ser reconfigurados um a um. Causa medida:
"Desconectar" arquiva a linha de `channel_sessions` (`app/api/v1/channel-sessions/[id]/route.ts`
DELETE) e todo connect cria uma linha NOVA (`fn_reserve_channel_connection`), com outro id.
Tudo que apontava para o id antigo fica preso numa conexão arquivada: o lembrete da agenda
devolve `canal_indicado_indisponivel`, automações guardam id morto no jsonb, conversas antigas
ficam presas e os follow-ups delas param.

Quase sempre volta o MESMO telefone. Às vezes entra outro chip, e os serviços devem ir com ele.

## Objetivos

1. **Mesmo telefone, automático:** quando uma conexão nova parear (`phone_number` gravado) com o
   mesmo telefone de uma conexão ARQUIVADA da mesma organização, tudo que apontava para a
   arquivada passa para a nova, sem clique.
2. **Outro telefone, por botão:** em Conexões, uma conexão conectada mostra
   "Assumir os serviços de <número antigo>" para cada conexão arquivada da organização que ainda
   tem algo apontando para ela. Confirma e transfere.
3. **Selo "Principal":** uma conexão por organização pode ser marcada como principal em Conexões.
   Telas que escolhem número (agenda, aviso de agendamento, automação, campanha) vêm com ela
   pré-selecionada quando ainda não há escolha. Ao transferir, se a antiga era a principal, a nova
   herda o selo.

## Fora (não-objetivos)

- Não muda como cada serviço envia mensagem; nenhum envio passa a "descobrir o principal" na hora.
- Não reabre a conexão arquivada nem muda o "Desconectar".
- Não junta histórico de duas conversas do mesmo contato (ver regra de conflito).

## Anti-objetivos

- Transferir entre ORGANIZAÇÕES diferentes (vazamento) — proibido; a função filtra pela org.
- Transferir de uma conexão que ainda está ativa (roubar serviços de um número vivo) — a origem
  precisa estar arquivada.
- Casar telefone por texto solto com formatação diferente: comparar só dígitos.

## Abordagens consideradas

- **A — Transferir as referências para a conexão nova (escolhida pelo usuário).** Uma operação
  única no banco repõe todas as referências; envio intocado; testável de uma vez.
- B — Cada serviço guarda "seguir o principal" e resolve no envio. Rejeitada: mexe em todo
  caminho de envio, risco de mandar pelo número errado.

## Como (decidido)

- **Função `public.fn_transferir_servicos_do_canal(p_org uuid, p_de uuid, p_para uuid)`**,
  `security definer`, numa transação (migration nova + apêndice no baseline; revogar de
  `public, anon`, conceder só a `service_role`):
  - valida: as duas conexões são de `p_org`; `p_de` arquivada; `p_para` não arquivada; diferentes;
  - percorre o CATÁLOGO (`pg_constraint`, FKs que referenciam `channel_sessions(id)`) e, para cada
    tabela/coluna, troca `p_de` por `p_para` filtrando `organization_id = p_org` quando a tabela
    tem essa coluna. Não usar lista fixa: tabela nova com FK entra sozinha;
  - **conflito de unicidade** (ex.: `conversations_unique_per_contact_session`,
    `channel_knobs` 1 por conexão, `campaign_channel_sessions`): a linha que colidiria com uma que
    a conexão nova JÁ tem fica na antiga, não é apagada. Exceção: tabelas de configuração 1-por-
    conexão (knobs, horários, política de roteamento, aviso de agendamento/caso) — a configuração
    da antiga VENCE: apaga a da nova (que é o padrão recém-criado) e move a da antiga;
  - jsonb das automações: troca o id em `config.channel_session_id` das ações;
  - selo principal passa para `p_para` se `p_de` era principal;
  - devolve a contagem por tabela.
- **Selo:** coluna `channel_sessions.is_principal boolean not null default false` + índice único
  parcial `(organization_id) where is_principal and archived_at is null`.
- **Disparo automático:** onde `phone_number` é gravado após parear (sync do GET em
  `[id]/route.ts`, `connect-evolution.ts`), se existir conexão arquivada da mesma org com os
  mesmos dígitos, chamar a função (a mais recente arquivada). Idempotente: sem referências, não
  faz nada.
- **Auditoria:** `channel.services_transferred` com de/para e contagens (sem telefone no log).
- **Botão manual:** rota `POST /api/v1/channel-sessions/[id]/assumir` `{ de: uuid }`, admin,
  `requireSupportWrite`, Zod; chama a mesma função.
- **Tela Conexões:** selo "Principal" e ação "Marcar como principal"; bloco "Assumir os serviços
  de …" na conexão conectada, com confirmação dizendo o que será transferido.

## Para o construtor decidir

- Nome final das mensagens e posição dos botões na tela de Conexões.
- Quais seletores recebem a pré-seleção do principal além de agenda e aviso de agendamento.

## Decisões do builder check (chamadas minhas)

1. **Várias arquivadas com o mesmo telefone:** o disparo automático consolida TODAS as
   arquivadas da org com os mesmos dígitos (da mais antiga para a mais recente), não só a
   última. Isso também serve de recuperação para quem já reconectou várias vezes antes desta
   versão: basta o número parear de novo, ou usar o botão manual. Sem backfill separado.
2. **"Configuração 1-por-conexão" é detectada pelo catálogo:** tabela cuja unique contém
   `channel_session_id` e, além dele, no máximo `organization_id`. Nessas, a linha da antiga
   vence (apaga a da nova, move a da antiga). Nas demais uniques (ex.: conversa por contato,
   campanha+conexão), a linha que colidiria fica na antiga.
3. **Referências fora de FK:** o construtor varre o código por outros jsonb/colunas que guardam
   id de conexão sem FK (agentes, campanhas, settings) e inclui cada um encontrado na função,
   com teste. O doc garante só as automações; o resto é medido, não suposto.
4. **Conversas movem** para a nova quando não há conflito — é o que faz follow-up e resposta
   voltarem a funcionar. Mensagens com FK para a conexão seguem pela varredura do catálogo.
5. **Quando dispara:** só quando `phone_number` passa de vazio/diferente para um valor (primeiro
   pareamento), não a cada leitura. Telefone reatribuído dentro da mesma org: aceito (o chip é
   da organização).
6. **Selo e permissão:** marcar principal é só para admin. Só conexões não arquivadas contam no
   índice único; se a antiga era principal, a nova recebe o selo e o tira de qualquer outra.
