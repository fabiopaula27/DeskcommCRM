-- manifest: **Proposta: parcelas, seções livres, contrato e visual.** Cinco colunas em `crm_proposals` (tipo_documento com CHECK proposta|contrato, visual_slug, parcelas jsonb, secoes jsonb, contrato jsonb) para o parcelamento estruturado, as seções do painel lateral, o tipo Contrato e os visuais do PDF.

alter table public.crm_proposals add column if not exists tipo_documento text not null default 'proposta';
alter table public.crm_proposals add column if not exists visual_slug text not null default 'padrao';
alter table public.crm_proposals add column if not exists parcelas jsonb not null default '[]'::jsonb;
alter table public.crm_proposals add column if not exists secoes jsonb;
alter table public.crm_proposals add column if not exists contrato jsonb;

alter table public.crm_proposals drop constraint if exists crm_proposals_tipo_documento_check;
alter table public.crm_proposals add constraint crm_proposals_tipo_documento_check
  check (tipo_documento in ('proposta', 'contrato'));

comment on column public.crm_proposals.tipo_documento is 'proposta | contrato. Contrato mostra as partes (jsonb contrato) e as cláusulas.';
comment on column public.crm_proposals.visual_slug is 'Visual do PDF (padrao, classico, moderno, corporativo, elegante, contrato_verde). Sem CHECK: slug desconhecido degrada para padrao na leitura.';
comment on column public.crm_proposals.parcelas is 'Parcelamento estruturado: [{vencimento YYYY-MM-DD, valor_cents, forma, observacao}]. Validado por Zod em lib/propostas/estrutura.ts.';
comment on column public.crm_proposals.secoes is 'Seções livres [{id, titulo, texto}]. Nula = documento montado pelo modelo, como antes.';
comment on column public.crm_proposals.contrato is 'Snapshot das partes do contrato {contratante, contratado, inicio, termino}. Nulo em proposta comum.';

notify pgrst, 'reload schema';
