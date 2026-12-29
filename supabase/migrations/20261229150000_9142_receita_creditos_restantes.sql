-- manifest: **Prospecção CNPJ Receita — saldo de créditos.** `prospecting_receita_settings` ganha `creditos_restantes` e `creditos_lidos_em`, preenchidos com o que a própria API devolve nas consultas (nenhuma chamada extra, para não gastar crédito).

alter table public.prospecting_receita_settings
  add column if not exists creditos_restantes numeric,
  add column if not exists creditos_lidos_em timestamptz;

grant select (creditos_restantes, creditos_lidos_em)
  on public.prospecting_receita_settings to authenticated;

notify pgrst, 'reload schema';
