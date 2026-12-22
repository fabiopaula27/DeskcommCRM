# Agente do sistema v2 — modelo, leitura guiada de arquivos e avaliação do atendimento

## Por quê
O dono quer que o Agente do sistema (que nunca fala com o cliente) (1) use a IA escolhida como os outros agentes, (2) leia arquivos recorrentes — ex.: o orçamento que ele sempre envia — e tire deles dados específicos, e (3) avalie a qualidade do atendimento dos funis escolhidos.

## Objetivos / não-objetivos
- Objetivos: as três partes abaixo, cada uma ligável por agente.
- Não-objetivos: relatório por atendente (a nota fica gravada para virar relatório depois); o agente continua sem enviar mensagem e sem apagar nada.
- Anti-objetivo: avaliação que roda a cada mensagem (custo) ou que avalia conversa fora dos funis marcados.

## Parte 1 — Empresa de IA → Modelo → Chave (sem SQL)
- A tela `app/app/ai/system-agents/_form.tsx` troca "Padrão da organização" + texto livre pelos três seletores de `AgentForm` ("A inteligência que ele usa"), reaproveitando `ModelPicker`.
- Grava as colunas que já existem: `credential_id` e `model`. A empresa sai da credencial/modelo (não é coluna).
- Deixar tudo vazio continua = padrão da organização.

## Parte 2 — Ler fotos e documentos, com modelo de exemplo
- Com "Ler fotos e documentos" ligado, aparecem **Foto** e **Documento** (cada uma liga/desliga).
- Cada tipo ligado tem: envio opcional de **arquivo de exemplo** (foto: imagem; documento: PDF) e **instrução** (texto, até 2.000 caracteres).
- Abordagem escolhida (A): quando chega um arquivo do tipo, a chamada da IA leva o arquivo recebido + o exemplo do mesmo tipo + a instrução. Rejeitada (B): descrever o exemplo uma vez ao salvar (mais barato, perde layout).
- Destino do que foi lido: os campos do contato/lead (permissão "Preencher campos") ou nota no resumo do lead (permissão "Escrever nota"), conforme a instrução; sem essas permissões, nada é gravado.
- **De quem ler** (por tipo): "Só da equipe" (padrão) | "Só do lead" | "Dos dois". Hoje o agente só acorda em `message.received` (`workers/agente-do-sistema.handler.ts`); para ler arquivo da equipe ele passa a acordar também quando a equipe envia mídia (CRM ou celular conectado), **só** se algum tipo ligado do agente aceitar a equipe. No turno, o arquivo só é lido se a direção casar com o "de quem ler" do seu tipo.
- Armazenamento: coluna `media_settings jsonb` em `system_agents` (`{ foto: {ativo, origem: "equipe"|"lead"|"ambos", instrucao, exemplo_path}, documento: {...} }`), exemplo no bucket privado já usado pelo sistema, caminho `<org>/system-agents/<agente>/<tipo>-exemplo.<ext>`, ≤ 10 MB. `read_media` segue sendo o interruptor geral.
- **"Equipe" = toda mensagem de saída com mídia** (atendente pelo CRM, celular conectado, agente de IA, campanha) — o dado não distingue quem enviou. Com **algum** tipo configurado, tipo não configurado não é lido; agente sem nenhum tipo configurado (anterior à v2) segue lendo só a mídia do lead e nunca acorda pela equipe.
- Um evento por mensagem de saída: vale só o do trigger (`message.sending`/`message.sent`/`message.outbound`, com `message_id` no payload); o `message.sent` explícito da rota de envio (sem `message_id`) é ignorado. Migration 9134 tira esses três tipos da lista de registro.

## Parte 3 — Avaliar o atendimento
- Nova permissão **"Avaliar o atendimento"** (`permissions.avaliar`, padrão desligada) + campo **"Avaliar depois de X horas paradas"** (`evaluate_after_minutes`, padrão 120, faixa 30–10080).
- Abordagem escolhida (A): cron a cada 10 min (mesmo padrão de `cron/lead-sem-resposta`) acha conversas cujo lead está num funil marcado do agente, com última mensagem há mais de X e **sem avaliação desde a última mensagem**; avalia e grava. Conversa que volta a andar é avaliada de novo quando parar. Rejeitada (B): agendar a cada mensagem.
- Saída: nota 0–10 + comentário curto (o que foi bem, o que melhorar) como **nota na linha do tempo do lead**, e linha em `system_agent_runs` com `outcome = 'avaliacao'` e `actions` contendo `{nota, comentario, atendente_id}`.
- Conta no limite diário do agente; cron sem efeito não audita (doutrina).

## SQL (migration + apêndice do baseline)
`alter table system_agents add column if not exists media_settings jsonb not null default '{}'`, `add column if not exists evaluate_after_minutes int not null default 120` + check de faixa; se `system_agent_runs.outcome` tiver CHECK, incluir `'avaliacao'`.

## Ordem de entrega
Parte 1 → Parte 2 → Parte 3, cada uma testável sozinha.

## Deixado ao construtor
Texto exato do prompt de avaliação; como achar "última mensagem" e "última avaliação" de forma eficiente; formato da nota na linha do tempo.
