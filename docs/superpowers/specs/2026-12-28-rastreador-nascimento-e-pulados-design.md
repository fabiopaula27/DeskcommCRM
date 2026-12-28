# Rastreador — evento ao nascer na etapa e envios pulados visíveis — design curto

**Por quê (medido em produção, dez/2026, 70 leads Meta):** 32 mandaram evento de etapa; 24 têm clique mas o negócio NASCEU numa etapa com regra e nunca saiu dela (o evento só sai em `lead.stage_changed`); 9 sem `ad_source_id` (ctwa_clid) entraram em etapa com regra e foram pulados em silêncio (`sem_atribuicao`, sem linha em `ad_conversion_dispatches`); 1 com clique, entrou depois da regra e não tem envio (anômalo). O relatório diz "Nenhuma pendência".

**Objetivo**
1. **Nascimento na etapa:** negócio criado (`lead.created`) direto numa etapa aberta com regra de etapa ligada — Meta (`meta_ads_conversion_rules`, handler `lib/conversoes/etapa-meta.handler.ts`) e Google (regras de qualificação, `lib/conversoes/qualificacao.handler.ts`) — manda o evento daquela etapa, com as mesmas travas (já enviado não repete; anterior a `configured_at` não envia; etapa precisa ser aberta e da org; plataforma de origem certa). Só dali para frente: `lead.created` anterior à regra não envia; nenhum reprocessamento do histórico.
2. **Pulados visíveis:** quando um envio de etapa/qualificação é pulado por motivo do LEAD (sem atribuição/sem clique, plataforma desconhecida, anterior à configuração), grava linha em `ad_conversion_dispatches` com `status='skipped'` e `reason` — sem impedir um envio posterior válido (o `sent` posterior substitui o `skipped`; nunca o contrário). Pulos que NÃO são do lead (outro evento, etapa sem regra, origem de outra plataforma, já enviado) continuam sem linha.
3. **Relatório:** Rastreador (tela e PDF) passa a mostrar "Pulados" e os motivos em "Por que não foi enviado", com rótulos em português ("Sem identificador do anúncio", "Antes da regra ser ligada", ...). Pendentes deixa de contar pulados.

**Fora:** reenvio dos leads antigos (item 4 — o usuário decide depois); o evento LeadSubmitted de nascimento já existente (`nascimento-meta.handler.ts`) não muda.

**Abordagens:** (A, escolhida) estender os handlers existentes para `lead.created` e registrar pulos no livro-razão já existente — sem migration (status/reason são text sem CHECK). (B, descartada) tabela nova de pulados — duplica o livro-razão.

**Sem migration.**
