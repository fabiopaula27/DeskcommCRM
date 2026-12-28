# Conversões: filtros que funcionam, Verificar envio, (i) explicativo e reenvio em lote

## Por quê
O usuário vê 70 leads Meta / 29 Google rastreados e só 40 / 5 envios e não consegue saber, pela tela,
se a diferença é normal ou erro. Os filtros do Histórico devolvem vazio. Não há como reenviar em lote.
Evento ≠ lead: só vira evento quem passou por momento com regra ligada, depois da regra.

## Decidido com o usuário
1. **Histórico › filtro Evento**: lista SÓ os event_name que têm ao menos um envio `sent` na org
   (distinct de `ad_conversion_dispatches`), com rótulo legível igual ao do relatório
   (ex.: "Etapa: Novo contato (Meta)", "Lead (Google)", "Compra"). Hoje é lista fixa + regras e os
   eventos MetaEtapa:<uuid> não batem → vazio. Garantir que os outros filtros (período, status,
   plataforma, busca) também retornem linhas; corrigir o que estiver quebrado (testar cada um).
2. **Botão "Verificar envio"** na aba Diagnóstico: para o período (mesmos 30 dias padrão do
   Rastreador), por plataforma (Meta, Google), conta os leads rastreados e reparte em motivos que
   SOMAM o total: Enviados (lead com ≥1 envio sent), Pulado (por motivo gravado: sem identificador,
   sem contato, plataforma desconhecida, antes da regra), Aguardando/erro, Nunca passou por etapa com
   regra (sem linha no livro-razão). Cada linha abre a lista de leads (título, link para o negócio).
   Os números de "leads rastreados" usam EXATAMENTE a mesma definição do Rastreador
   (lib/relatorios/rastreador.ts) para bater.
3. **Círculo (i)** com tooltip de uma frase em cada número do Rastreador (cards de topo e dos
   blocos Meta/Google: Leads do anúncio, Cliques, Vendas, Receita, Enviados, Pendentes, Pulados,
   Recusados, por tipo, por que não foi enviado) e nos cartões do Diagnóstico — mesmo componente/
   padrão do Relatório de atendimento (reusar o que já existe lá). Ex.: Enviados = "eventos aceitos
   pela plataforma; um lead pode gerar mais de um". Textos em pt-BR (i18n como o resto).
4. **Botão "Reenviar não enviados"** no Histórico (opção A): reenvia em lote as linhas da lista
   FILTRADA que tentaram sair e não saíram (status error, e skipped que tenha o retrato
   event_occurred_at + evento — os mesmos critérios de `fn_solicitar_reenvio_conversao`). Mostra
   antes "X eventos serão reenviados" e confirma. NÃO cria evento para lead que nunca teve linha.
   Limite por clique (ex.: 200). Usa o mesmo caminho do reenvio por linha (mesma RPC/rota), com
   papel/auditoria/rate limit iguais.

## Fora
Criar evento retroativo para quem nunca teve; migration (evitar; se inevitável, tripla completa
com próximo número livre 9138).
