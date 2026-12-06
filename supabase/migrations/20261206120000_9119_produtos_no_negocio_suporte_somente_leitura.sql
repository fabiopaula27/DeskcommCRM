-- manifest: **Platform admin `support_readonly` deixa de escrever em `crm_lead_products`.** A policy `crm_lead_products_write` da 9117 aceitava `fn_is_platform_admin()`, que ignora o scope do JWT — o suporte somente-leitura gravava itens do negócio. Troca para `fn_is_platform_admin_full()` no USING e no WITH CHECK (mesmo desenho de `crm_tasks_write`, 0533); a leitura (`crm_lead_products_select`) mantém a função pura. Forward-fix da 9117, com par no `baseline.sql`; vigiado pela conta global de `tests/invariants/platform-admin-full-so-escreve.test.ts`.

-- ============================================================================
-- 9119 — PRODUTOS NO NEGÓCIO: SUPORTE SOMENTE-LEITURA NÃO ESCREVE
--
-- A 9117 criou `crm_lead_products_write` (FOR ALL) com `fn_is_platform_admin()`
-- no USING e no WITH CHECK. Essa função é verdadeira para QUALQUER platform
-- admin, inclusive o de `scope = 'support_readonly'` — que, pela doutrina da
-- 0508/0529/0533, lê e não escreve. Toda policy de escrita de `public` usa
-- `fn_is_platform_admin_full()`; esta era a única exceção nova.
--
-- A leitura (`crm_lead_products_select`) segue com a função pura: o suporte
-- somente-leitura continua VENDO os itens do negócio.
--
-- Não edita a 9117 (já aplicada): recria a policy. Idempotente.
-- ============================================================================

drop policy if exists crm_lead_products_write on public.crm_lead_products;
create policy crm_lead_products_write on public.crm_lead_products
  using (
    public.fn_is_platform_admin_full()
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent'))
  )
  with check (
    public.fn_is_platform_admin_full()
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'agent')
        and exists (select 1 from public.crm_leads l where l.id = lead_id and l.organization_id = crm_lead_products.organization_id))
  );

notify pgrst, 'reload schema';
