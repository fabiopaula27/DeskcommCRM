# Celular no relatório, estrelas da avaliação e conversas anteriores — design

## Por quê
Parte do atendimento acontece pelo WhatsApp do celular (mensagens marcadas "Celular",
`sent_via = 'external_device'`, sem `sent_by_user_id`). Hoje o Relatório de atendimento
ignora essas respostas, e o agente de atendimento só olha conversas dos últimos 7 dias.
O gestor quer ver o atendimento real e a qualidade dada pelo agente, inclusive do passado.

## O que muda (decidido pelo usuário)
1. **Celular conta no relatório — opção B.** Resposta de saída vinda do aparelho, sem autor,
   conta como resposta humana nos totais da equipe e por canal (1ª resposta, conversas com
   resposta). Não soma para nenhum atendente: na aba Atendentes aparece uma linha própria
   "Celular (sem atendente)". Continuam fora: IA, automação, campanha, reação, sistema,
   histórico importado.
2. **Estrelas.** Nota 0–100 do agente → 0–5 estrelas com meia (nota/20, arredonda a 0,5).
   - Visão geral: cartão "Qualidade do atendimento" (média em estrelas + nº de conversas
     avaliadas no período + variação vs período anterior).
   - Atendentes: coluna de estrelas (a linha Celular não tem estrela própria — a avaliação
     já mede a conversa e é atribuída como hoje).
   - Sem agente de atendimento ativo na organização: o cartão mostra aviso "Nenhum agente de
     atendimento ativo — as estrelas aparecem quando um agente avaliar as conversas" com link
     para IA › Agentes do sistema. Agente ativo sem avaliações no período: "Ainda sem
     avaliações neste período".
   - O chat do relatório ganha a média em estrelas na ferramenta de avaliações.
3. **Conversas anteriores — misto 1+2.**
   - Campo no agente: "Avaliar conversas dos últimos N dias" (padrão 30, mín 7, máx 90).
     A rotina de 10 em 10 min passa a buscar candidatas nessa janela (hoje fixa em 7 dias),
     mais recentes primeiro, respeitando o limite diário de avaliações que já existe.
   - Botão "Avaliar conversas antigas agora" na tela do agente: abre um diálogo com o período
     (até 90 dias) e mostra quantas conversas seriam avaliadas e quantas cabem no limite de
     hoje; ao confirmar, enfileira de uma vez até o que cabe no limite diário. O resto segue
     pela rotina nos dias seguintes. Nunca passa do limite diário (proteção de custo).
4. **Data da conversa.** As notas entram no relatório pela data da conversa, não pela data
   da avaliação: nova coluna `service_evaluations.conversa_em` (= horário da última mensagem
   avaliada), preenchida na gravação; linhas antigas ficam com `created_at` (backfill na
   migration). Filtros de período do relatório usam `conversa_em`.

## Fora do escopo
Descobrir qual pessoa respondeu pelo celular; reavaliar conversa já avaliada; mudar a régua
da nota.

## Abordagem
Ajustar a regra única de resposta humana (`fn_rel_atend_msg_humana`) com um parâmetro que
distingue "da equipe com autor" e "do celular"; as funções `fn_rel_atend_*` passam a somar
celular nos totais e devolver a linha `user_id = null` rotulada "Celular" em atendentes, e
`nota_media`/`avaliadas` na visão geral. Migration 9137 (forward-fix das funções da 9136 +
coluna `conversa_em` + `evaluation_settings.janela_dias`), com apêndice no baseline.
Rejeitado: marcar celular com um usuário fictício (quebra a regra "nada que não é verdade").

## Riscos
- Celular só é reconhecido quando o eco chega com `sent_via = 'external_device'`; outros
  provedores que não marcam isso continuam fora (documentar).
- SQL não executado localmente: prova é o `test:db` no CI.
