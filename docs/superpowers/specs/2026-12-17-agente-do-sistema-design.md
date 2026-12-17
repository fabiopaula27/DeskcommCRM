# Agente do sistema — desenho

## Intenção

O dono quer uma IA que **só opera o CRM** e **nunca fala com o cliente**. Ela lê as conversas do lead, incluindo fotos e documentos, e age conforme instruções escritas em linguagem livre. Exemplos de instrução:

- "se a foto for de medidas, mover para Orçamento";
- "se mandou receita, etiquetar Receita e mover para Análise".

Hoje isso não existe. O Operador (`lib/agent-engine/agent/operator-turn.ts`) já é silencioso, mas tem três limites:

- só roda depois do turno de um agente que responde;
- não vê mídia;
- pula quando há atendimento humano.

O dono quer a IA em **todas** as conversas, inclusive as que estão só com atendente.

## Metas

- Uma página nova, **IA › Agente do sistema**, com porta em "Ver tudo" de IA. Nela se cadastra um ou mais agentes do sistema. Cada um tem:
  - nome;
  - ligado ou desligado;
  - instruções em texto livre;
  - provedor, modelo e credencial (as mesmas credenciais de IA já cadastradas);
  - funis em que atua;
  - permissões;
  - "ler fotos e documentos", ligado por padrão.
- Gatilho: cada mensagem nova do cliente, de conversa que não é de grupo, cujo lead ativo está num dos funis marcados. Antes de rodar espera ~60 s, para juntar mensagens seguidas, e então roda uma vez.
- Roda com ou sem atendente e com ou sem agente de atendimento.
- Lê as últimas mensagens da conversa, incluindo imagens e PDFs recentes (`buildNativeMediaParts`).
- Permissões, como liga/desliga:

  | Ligadas por padrão | Desligadas por padrão |
  |---|---|
  | Mover etapa | Trocar o responsável |
  | Etiquetas | Criar tarefa |
  | Preencher campos personalizados | Abrir aviso na Central |
  | Nota no histórico | Marcar ganho ou perda |

- Histórico visível de cada execução:
  - na página do agente: quando rodou, o lead, o que fez e o motivo;
  - na linha do tempo do lead: "Agente do sistema: …".

## Não-metas

- Mandar mensagem, de qualquer forma. A ferramenta não existe no conjunto do agente; o bloqueio não depende do prompt.
- Apagar qualquer coisa.
- Agir fora dos funis marcados, ou mover para etapa de outro funil.
- Rodar sobre mensagens antigas ou fazer varredura retroativa.
- Rodar com gatilho por horário: só a mensagem nova dispara.

## Anti-metas (falha mesmo funcionando)

- O agente mexe no lead que o atendente acabou de mover e "desfaz" a escolha humana.
- Gasta a chave de IA do cliente em toda mensagem sem que o dono perceba. O custo tem de aparecer na tela.
- Faz algo e ninguém consegue ver o quê nem por quê.

## Restrições

- **Multi-tenant.** Tabela nova com `organization_id`, RLS `tenant_isolation_<tabela>_all` e todo acesso admin filtrado por organização.
- **Migration.** A mudança sai em três partes: migration versionada, apêndice idempotente no `baseline.sql` e linha `-- manifest:`. O dono roda o SQL à mão no Supabase.
- **Gatilho fora do banco.** Não entra em `fn_service_inbound` e trigger não faz HTTP. O worker consome o evento da mensagem recebida e enfileira um job novo, `system_agent_turn`, com chave de deduplicação por (org, contato) e atraso de ~60 s.
- **Gravação de campo personalizado.** A trava de `crm_update_lead` (`lib/mcp/conferencia-de-campos.ts`) só deixa a IA gravar o que o cliente disse. Ela continua valendo:
  - valor tirado de documento ou foto vai por `crm_propose_lead_fields_from_document`, o caminho já existente de propor campos a partir de documento;
  - o que for recusado vira nota no histórico.
- **Auditoria.** As ferramentas de escrita já auditam. A execução que não fez nada não audita.
- **Canais.** Sem nome de provedor fora de `lib/channels`.
- **Limites do motor.** Interruptor geral de IA e orçamento de gasto da organização valem como nos outros turnos. Contato bloqueado ou com opt-out **não** impede o agente, porque ele não fala com ninguém.

## Abordagens consideradas

- **A — Tipo novo, "Agente do sistema", com página, tabela e job próprios (escolhida pelo dono).** Fica isolado do atendimento, sem risco para o que já funciona. Custa mais trabalho: migration, página nova e um handler novo no motor.
- **B — Ampliar o Operador.** Menos código, mas o Operador está preso à configuração de cada agente de atendimento e mudaria o comportamento atual. Descartada.
- **C — Automação com passo de IA.** Descartada: as automações não leem mídia, e instrução livre não cabe ali.

## Decisões de como

- **Tabela própria `system_agents`.** Não reusa `ai_agents`, que tem versões imutáveis e publicação e serve a quem responde. Campos:
  - `organization_id`, `name`, `enabled`, `instructions`;
  - `credential_id`, `model`;
  - `pipeline_ids uuid[]`, `permissions jsonb`, `read_media bool`, `daily_run_limit int default 500`;
  - auditoria de criação e atualização.
- **Tabela `system_agent_runs`** para o histórico, com retenção curta. Campos:
  - org, agente, contato, lead, conversa;
  - quando;
  - desfecho: `agiu` | `nada_a_fazer` | `pulado:<motivo>` | `erro`;
  - ações (lista de ferramenta, alvo e resumo);
  - motivo;
  - tokens e custo.
- **Ferramentas por lista de permitidas** (fechada; ferramenta nova fica fora por padrão):

  | Permissão | Ferramenta |
  |---|---|
  | Mover etapa | `crm_move_lead_stage`, recusando etapa de outro funil e etapa de ganho/perda sem a permissão |
  | Etiquetas | `crm_manage_tags` |
  | Campos | `crm_update_lead` (só `custom_fields`) + `crm_propose_lead_fields_from_document` |
  | Nota | nota na linha do tempo do lead |
  | Responsável | `crm_assign_conversation` |
  | Tarefa | a mesma criação de `crm_tasks` usada pelas automações (`lib/automation/actions/create-task.ts`) |
  | Central | `insertInboxItem` |
  | Leitura, sempre | `crm_get_lead`, `crm_list_stages`, `crm_list_tags` |

- **Vários agentes no mesmo funil.** Cada um roda; a página avisa quando dois cobrem o mesmo funil.
- **Respeito ao humano.** Se uma pessoa mudou a etapa ou as etiquetas do lead nos últimos 10 min, o agente não mexe naquele campo nessa execução. Ele registra `pulado: mudança humana recente` para a parte pulada.

## Decisões tomadas na revisão (chamadas minhas, conferir)

- **Um job por (agente, contato)**, deduplicado nos ~60 s. Agente desligado ou editado é relido na execução.
- **Escopo:** roda sobre o lead ativo do contato que estiver num funil do agente. Se o contato não tem lead ativo nesse funil, a execução é pulada com `pulado:sem_lead`.
- **"Mudança humana recente"** = atividade de etapa ou etiqueta com ator usuário nos últimos 10 min. Se o ator não puder ser determinado, conta como humana, e na dúvida o agente não mexe. Isso não exige coluna nova.
- **Orçamento:** o orçamento de gasto da organização barra a execução (`pulado:orcamento`). A tela mostra execuções e custo dos últimos 7 dias por agente. **Limite diário por agente (decisão do dono):** coluna `daily_run_limit int`, padrão **500**, editável na página entre 1 e 100000. As execuções contam por dia no fuso da organização. Ao atingir o limite, as execuções seguintes do dia viram `pulado:limite_diario`, e a página mostra o aviso "Limite diário atingido — volta amanhã" até a virada do dia.
- **Histórico:** retenção de 90 dias, com expurgo no cron de retenção existente. Guarda só ações e motivo, nunca o texto da conversa. Entra no cascade de anonimização da LGPD.
- **Destino:** núcleo. Opera o funil, que é núcleo; com nenhum agente cadastrado, nada muda.

## O que fica para quem constrói

- Como o worker escuta a mensagem recebida (`event_log` ou o listener que já existe) e a forma exata do job.
- Quantas mensagens e mídias entram no contexto. Sugestão: as últimas 30 mensagens e as 4 mídias mais recentes.
- O texto do sistema que enquadra as instruções do dono.
- O layout da página, seguindo as páginas de IA existentes, e a estimativa de custo mostrada na tela.
