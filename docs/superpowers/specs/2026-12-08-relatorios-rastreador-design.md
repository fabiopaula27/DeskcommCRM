# Relatórios › Rastreador de conversões — design (aprovado 2026-12-08)

## Intenção
O dono quer ver, no período, quantos leads vieram rastreados de cada plataforma
(Meta, Google), quantos viraram venda, e o que foi enviado de conversão para cada
uma — Meta e Google lado a lado.

## Abordagem
Uma aba nova "Rastreador" em `/app/relatorios`, mesmo filtro de período e mesmo
piso de papel (manager+) das outras abas. Uma rota GET de leitura soma no servidor
(service role + `organization_id` da org ativa). Sem migration.

## Números (período = created_at do contato / closed_at do negócio / attempted_at do envio)
- Topo: Leads (contatos criados), Com rastreio (`source_metadata.ad_platform` ∈ meta_ads|google_ads),
  Sem rastreio, Vendas (negócios won de contatos do período… ver abaixo), Taxa (vendas ÷ leads).
- Por plataforma (Meta | Google):
  - Leads do anúncio: contatos do período com `ad_platform` da plataforma.
  - Cliques capturados: linhas de `meta_ads_click_refs` / `google_ads_click_refs` no período.
  - Vendas e Receita: `crm_leads` status won, `closed_at` no período, contato com aquela origem.
  - Eventos enviados: `ad_conversion_dispatches` da plataforma no período, por status
    (sent / pendente = skipped / error), com o recorte "outra origem" (Meta,
    `PurchaseOutraOrigem`) e "sem clique" (Google, `PurchaseSemCliqueGoogle`).
  - Motivos de não envio: contagem por `reason` dos skipped/error.
- Gráfico: leads por dia (fuso da org) Meta × Google × sem rastreio.

## Decisões do agente
- Venda = origem real do contato, não a plataforma de destino do envio.
- Vendas do topo = todas as vendas ganhas no período (closed_at), e Taxa = vendas ÷ leads do período.
- PDF: a aba entra no mesmo botão PDF só se couber sem retrabalho; senão fica fora nesta entrega.
