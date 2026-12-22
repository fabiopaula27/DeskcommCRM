-- manifest: dados da empresa contratada na organização (nome fantasia, e-mail, telefone, endereço, CEP, cidade/UF) para preencher o contratado de propostas e contratos
alter table public.organizations add column if not exists trade_name text;
alter table public.organizations add column if not exists company_email text;
alter table public.organizations add column if not exists company_phone text;
alter table public.organizations add column if not exists company_address text;
alter table public.organizations add column if not exists company_zip text;
alter table public.organizations add column if not exists company_city_uf text;
