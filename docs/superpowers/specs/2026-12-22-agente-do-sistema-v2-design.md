# Agente do sistema v2 — modelo e leitura guiada de arquivos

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
**Removida a pedido do dono (2026-12-22).** Não há permissão `avaliar`, coluna `evaluate_after_minutes`, desfecho `avaliacao` nem cron de avaliação.

## SQL (migration + apêndice do baseline)
`alter table system_agents add column if not exists media_settings jsonb not null default '{}'` + check de objeto. O CHECK de `system_agent_runs.outcome` fica como a 9127 definiu.

## Ordem de entrega
Parte 1 → Parte 2, cada uma testável sozinha.

## Deixado ao construtor
Formato exato do briefing de mídia (instrução + exemplo) enviado ao modelo.
