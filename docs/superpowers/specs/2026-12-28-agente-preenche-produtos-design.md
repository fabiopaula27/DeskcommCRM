# Agente padrão preenche produtos/serviços e valor — design curto

**Por quê:** o funil mostrar o valor real de cada negócio sem a equipe preencher à mão.

**O quê:** no agente do sistema tipo `padrao`, nova permissão **"Preencher produtos e serviços"** (desligada por padrão). Ligada, mostra o seletor **"De onde tirar a informação"**: `conversa` (Da conversa, padrão) · `midia` (Somente de documento ou foto) · `ambos` (Do que estiver disponível). Com `midia`/`ambos` e "Ler foto e documento" desligado, a tela avisa: "Ligue *Ler foto e documento* para usar esta opção."

**Comportamento (ação nova do agente, gated pela permissão):**
- Só vincula produtos do **catálogo** da org (`products`), nunca inventa; desconhecido → ignora.
- Preço: catálogo; se a fonte cita valor fechado explícito, usa esse; "sob orçamento" sem preço → `null` ("a definir"). Nunca chuta.
- Só **acrescenta**: não remove item e não duplica (mesmo `product_id` já no negócio → não cria outro).
- **Valor do negócio** (`crm_leads.value_cents`) = total dos itens com preço (mesma regra de `totalDosItens`), atualizado só se o valor atual é nulo/0 OU igual ao total dos itens ANTES desta ação (valor que veio dos produtos). Valor digitado à mão diferente → não mexe.
- Fonte `midia`: a ação só é aceita numa rodada em que o agente leu um documento/foto (respeitando a origem equipe/lead/ambos já configurada); senão recusa com motivo. `conversa`: instrução usa só o texto. `ambos`: qualquer um.
- Escrita via o mesmo envoltório/registro das outras ações do agente (histórico de execuções), org da sessão do job.

**Abordagens:** (A, escolhida) ação local do agente padrão reaproveitando `crm_lead_products` e `lib/negocios/produtos-do-negocio.ts`. (B, descartada) automação de funil — não lê conversa.

**Sem migration:** a permissão e a fonte moram no jsonb `permissions` (`produtos: boolean`, `produtos_fonte: "conversa"|"midia"|"ambos"`).
