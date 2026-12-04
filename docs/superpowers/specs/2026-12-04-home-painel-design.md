# Home — painel de abertura do CRM

## Por quê
Hoje o login cai no Inbox. O dono quer uma porta de entrada que mostre, de cara,
como o comercial está indo — e o atendente, como ELE está indo.

## O que é
- Página nova `/app/home`, item **Home** no topo do menu (acima do grupo
  Atendimento / Inbox).
- Depois do login, o destino passa a ser a Home (antes: Inbox). Se a Home
  estiver oculta pela configuração de interface, segue a regra atual.
- Cabeçalho: data de hoje, **"Olá, {nome da empresa}"** — `organizations.display_name`,
  o nome cadastrado em Admin › Empresas; sem ele, `name`. Botões: Leads, Abrir funil.

## Quem vê o quê
- `agent` (e `viewer`): só leads com `owner_user_id` = ele.
- `manager` / `admin`: a organização inteira.
- Sempre filtrado por `organization_id` da sessão.

## Blocos (fuso da organização)
1. **Cartões**: Total de leads (+hoje, +no mês) · Vendas fechadas no mês
   (`status = won`, `closed_at` no mês, taxa de conversão) · Receita do mês
   (soma `value_cents` dos ganhos no mês, moeda da org) · Leads em aberto no funil.
2. **Desempenho comercial**: série de Receita / Vendas / Leads, alternando
   30 dias (por dia) e 12 meses (por mês).
3. **Resumo**: taxa de conversão (ganhos ÷ leads), base cadastrada, no funil, vendas fechadas.
4. **Leads por mês**: barras dos últimos 12 meses.
5. **Canais de aquisição**: rosca por `source` dos leads dos últimos 30 dias.

## Abordagens
- **A (escolhida)**: agregação no servidor Next, consultas Supabase filtradas;
  sem migration. Folga larga para a base atual (~800 leads); limite de leitura
  explícito para não estourar em base grande.
- B: função SQL agregadora — mais rápida em escala, exige migration+baseline. Recusada por ora.
- C: reaproveitar /app/metrics — mede outra coisa. Recusada.

## Fora do escopo
Metas, comparativo com período anterior, filtros por funil, exportar.

## Deixado ao construtor
Visual próprio do SOLUTCRM via frontend-design (a imagem é referência de conteúdo,
não de marca); textos pelo i18n; estado vazio útil ("nenhuma venda ainda — abra o funil").
