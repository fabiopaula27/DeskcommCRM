-- manifest: **Número principal.** `channel_sessions.is_principal` (um por organização entre as não arquivadas) e `fn_transferir_servicos_do_canal`, que move toda referência de uma conexão ARQUIVADA para a nova (FKs pelo catálogo, jsonb das automações e da prospecção) para os serviços não perderem o WhatsApp ao reconectar.
--
-- Por quê: "Desconectar" arquiva a linha de `channel_sessions` e todo connect cria
-- uma linha NOVA. Tudo que apontava para o id antigo (lembrete da agenda, avisos,
-- automações, campanhas, agentes, conversas) ficava preso numa conexão arquivada.
--
-- A função varre `pg_constraint` (FKs para `channel_sessions(id)`, simples ou
-- compostas com `organization_id`), sem lista fixa: tabela nova com FK entra sozinha.
--   * Configuração 1-por-conexão (unique NÃO parcial cujas colunas são só a coluna
--     da conexão, ou ela + `organization_id`): a linha da antiga VENCE — apaga a da
--     nova e move a da antiga. Só quando a antiga tem linha ali.
--   * Demais: UPDATE em bloco; em `unique_violation`, linha a linha, e a que colide
--     fica na antiga (nunca é apagada).
--   * Tabela com `conversation_id`: a linha só segue se a conversa dela seguiu
--     (`fn_service_inbound` exige conversa e mensagem no mesmo canal).
--   * `ai_agent_versions` publicada é imutável por gatilho; a transferência liga
--     `deskcomm.transferencia_de_canal` só nesta transação, e o gatilho poupa SÓ
--     `channel_session_id` sob ela. Todo o resto continua congelado.
-- Idempotente; sem BEGIN/COMMIT; psql puro.

alter table public.channel_sessions add column if not exists is_principal boolean not null default false;

create unique index if not exists channel_sessions_principal_por_org
  on public.channel_sessions (organization_id)
  where is_principal and archived_at is null;

comment on column public.channel_sessions.is_principal is
  'Conexão principal da organização (no máximo uma entre as não arquivadas). Telas que escolhem número vêm com ela pré-selecionada; ao transferir serviços, a nova herda o selo.';

-- A trava da versão publicada passa a poupar SÓ `channel_session_id`, e só sob
-- `deskcomm.transferencia_de_canal = on` (ligado por fn_transferir_servicos_do_canal,
-- local à transação). Mesma lista da última definição (migration 9101).
create or replace function fn_ai_agent_version_content_immutable() returns trigger
-- search_path fixo na PRÓPRIA definição: um create or replace sem a cláusula
-- apaga o alter function ... set search_path da 0521 (invariante
-- tests/invariants/avisos-do-security-advisor.test.ts).
language plpgsql set search_path = '' as $fn$
begin
  if old.status <> 'draft' and (
       new.system_prompt          is distinct from old.system_prompt
    or new.provider               is distinct from old.provider
    or new.model                  is distinct from old.model
    or new.credential_id          is distinct from old.credential_id
    or new.tool_ids               is distinct from old.tool_ids
    or new.trigger_config         is distinct from old.trigger_config
    or (new.channel_session_id    is distinct from old.channel_session_id
        and coalesce(current_setting('deskcomm.transferencia_de_canal', true), '') <> 'on')
    or new.max_steps              is distinct from old.max_steps
    or new.token_budget           is distinct from old.token_budget
    or new.cost_budget_cents      is distinct from old.cost_budget_cents
    or new.history_message_window is distinct from old.history_message_window
    or new.history_token_window   is distinct from old.history_token_window
    or new.handoff_keywords       is distinct from old.handoff_keywords
    or new.handoff_tool_enabled   is distinct from old.handoff_tool_enabled
    or new.handoff_legal_enabled  is distinct from old.handoff_legal_enabled
    or new.followup               is distinct from old.followup
    or new.multimodal_input       is distinct from old.multimodal_input
    or new.video_frames_enabled   is distinct from old.video_frames_enabled
    or new.split_messages         is distinct from old.split_messages
    or new.split_max_chars        is distinct from old.split_max_chars
    or new.cases_enabled          is distinct from old.cases_enabled
    or new.operator_enabled       is distinct from old.operator_enabled
    or new.operator_model         is distinct from old.operator_model
    or new.operator_tool_ids      is distinct from old.operator_tool_ids
    or new.pipeline_ids           is distinct from old.pipeline_ids
    or new.knowledge_source_ids   is distinct from old.knowledge_source_ids
    or new.proposal_ai_draft_enabled is distinct from old.proposal_ai_draft_enabled
    or new.inbound_debounce_ms    is distinct from old.inbound_debounce_ms
    or new.reply_min_interval_ms  is distinct from old.reply_min_interval_ms
    or new.voz_enabled            is distinct from old.voz_enabled
    or new.voz_quando             is distinct from old.voz_quando
    or new.version_number         is distinct from old.version_number
    or new.agent_id               is distinct from old.agent_id
    or new.organization_id        is distinct from old.organization_id
  ) then
    raise exception 'ai_agent_versions % é imutável (status=%): mudança de conteúdo = versão draft nova; rollback = revert (clona + publica)',
      old.id, old.status;
  end if;
  return new;
end;
$fn$;

create or replace function public.fn_transferir_servicos_do_canal(p_org uuid, p_de uuid, p_para uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_de   public.channel_sessions;
  v_para public.channel_sessions;
  v_id_attnum smallint;
  r record;
  l record;
  v_alvo text;
  v_filtro text;
  v_tem_org boolean;
  v_tem_conversa boolean;
  v_um_por_conexao boolean;
  v_n bigint;
  v_m bigint;
  v_contagens jsonb := '{}'::jsonb;
begin
  if p_org is null or p_de is null or p_para is null then
    raise exception 'canal_de_outra_org' using errcode = 'PT400';
  end if;
  if p_de = p_para then
    raise exception 'mesmo_canal' using errcode = 'PT400';
  end if;

  select * into v_de from public.channel_sessions
   where id = p_de and organization_id = p_org for update;
  if not found then
    raise exception 'canal_de_outra_org' using errcode = 'PT400';
  end if;
  select * into v_para from public.channel_sessions
   where id = p_para and organization_id = p_org for update;
  if not found then
    raise exception 'canal_de_outra_org' using errcode = 'PT400';
  end if;
  if v_de.archived_at is null then
    raise exception 'origem_nao_arquivada' using errcode = 'PT400';
  end if;
  if v_para.archived_at is not null then
    raise exception 'destino_arquivado' using errcode = 'PT400';
  end if;

  perform set_config('deskcomm.transferencia_de_canal', 'on', true);

  select a.attnum into v_id_attnum
    from pg_attribute a
   where a.attrelid = 'public.channel_sessions'::regclass and a.attname = 'id';

  -- Uma linha por (tabela, coluna que aponta para channel_sessions.id). A FK pode
  -- ser simples ou composta com organization_id; outras composições ficam de fora.
  -- `conversations` primeiro: quem tem conversation_id segue a conversa.
  for r in
    select * from (
    select distinct t.oid as relid, n.nspname, t.relname, col.attname as coluna, col.attnum as colnum
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      cross join lateral generate_subscripts(c.conkey, 1) as i
      join pg_attribute col on col.attrelid = c.conrelid and col.attnum = c.conkey[i]
     where c.contype = 'f'
       and c.confrelid = 'public.channel_sessions'::regclass
       and c.conrelid <> 'public.channel_sessions'::regclass
       and c.confkey[i] = v_id_attnum
       and not exists (
         select 1 from generate_subscripts(c.conkey, 1) as j
           join pg_attribute oa on oa.attrelid = c.conrelid and oa.attnum = c.conkey[j]
          where j <> i and oa.attname <> 'organization_id')
    ) fks
     order by (fks.relname <> 'conversations'), fks.nspname, fks.relname, fks.coluna
  loop
    v_alvo := format('%I.%I', r.nspname, r.relname);

    select exists (select 1 from pg_attribute where attrelid = r.relid and attname = 'organization_id'
                   and attnum > 0 and not attisdropped) into v_tem_org;
    select exists (select 1 from pg_attribute where attrelid = r.relid and attname = 'conversation_id'
                   and attnum > 0 and not attisdropped) into v_tem_conversa;

    v_filtro := '';
    if v_tem_org then
      v_filtro := v_filtro || format(' and organization_id = %L::uuid', p_org);
    end if;
    if v_tem_conversa and r.relname <> 'conversations' then
      v_filtro := v_filtro || format(
        ' and (conversation_id is null or conversation_id in (select cv.id from public.conversations cv where cv.organization_id = %L::uuid and cv.channel_session_id = %L::uuid))',
        p_org, p_para);
    end if;

    -- 1-por-conexão: unique (constraint ou índice, PK inclusa) NÃO parcial e sem
    -- expressão, cujas colunas são {coluna} ou {organization_id, coluna}.
    select exists (
      select 1
        from pg_index ix
       where ix.indrelid = r.relid
         and ix.indisunique
         and ix.indpred is null
         and ix.indexprs is null
         and r.colnum = any (ix.indkey::smallint[])
         and not exists (
           select 1 from unnest(ix.indkey::smallint[]) as k(attnum)
             join pg_attribute ka on ka.attrelid = r.relid and ka.attnum = k.attnum
            where k.attnum <> r.colnum and ka.attname <> 'organization_id')
    ) into v_um_por_conexao;

    v_n := 0;
    if v_um_por_conexao then
      execute format('select count(*) from %s where %I = $1%s', v_alvo, r.coluna, v_filtro)
        into v_m using p_de;
      if v_m > 0 then
        execute format('delete from %s where %I = $1%s', v_alvo, r.coluna, v_filtro) using p_para;
        execute format('update %s set %I = $1 where %I = $2%s', v_alvo, r.coluna, r.coluna, v_filtro)
          using p_para, p_de;
        get diagnostics v_n = row_count;
      end if;
    else
      begin
        execute format('update %s set %I = $1 where %I = $2%s', v_alvo, r.coluna, r.coluna, v_filtro)
          using p_para, p_de;
        get diagnostics v_n = row_count;
      exception when unique_violation then
        -- O bloco inteiro voltou; linha a linha, a que colide fica na antiga.
        v_n := 0;
        for l in execute format('select ctid as linha from %s where %I = $1%s', v_alvo, r.coluna, v_filtro)
          using p_de
        loop
          begin
            execute format('update %s set %I = $1 where ctid = $2', v_alvo, r.coluna)
              using p_para, l.linha;
            v_n := v_n + 1;
          exception when unique_violation then
            null;
          end;
        end loop;
      end;
    end if;

    if v_n > 0 then
      v_contagens := v_contagens || jsonb_build_object(r.relname || '.' || r.coluna, v_n);
    end if;
  end loop;

  -- Referências sem FK, em jsonb (medidas no código, lib/**):
  -- automation_rules.actions[*].config.channel_session_id (send_whatsapp_message,
  -- send_ai_message, ...).
  update public.automation_rules ar
     set actions = (
       select jsonb_agg(
                case when e.a->'config'->>'channel_session_id' = p_de::text
                     then jsonb_set(e.a, '{config,channel_session_id}', to_jsonb(p_para::text))
                     else e.a end
                order by e.ord)
         from jsonb_array_elements(ar.actions) with ordinality as e(a, ord))
   where ar.organization_id = p_org
     and jsonb_typeof(ar.actions) = 'array'
     and exists (select 1 from jsonb_array_elements(ar.actions) x(a)
                  where x.a->'config'->>'channel_session_id' = p_de::text);
  get diagnostics v_n = row_count;
  if v_n > 0 then
    v_contagens := v_contagens || jsonb_build_object('automation_rules.actions', v_n);
  end if;

  -- prospecting_campaigns.config e .agent_setup guardam channel_session_id no topo
  -- (lib/prospecting/schema.ts, lib/prospecting/agent-setup-schema.ts).
  update public.prospecting_campaigns pc
     set config = jsonb_set(pc.config, '{channel_session_id}', to_jsonb(p_para::text))
   where pc.organization_id = p_org
     and jsonb_typeof(pc.config) = 'object'
     and pc.config->>'channel_session_id' = p_de::text;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    v_contagens := v_contagens || jsonb_build_object('prospecting_campaigns.config', v_n);
  end if;

  update public.prospecting_campaigns pc
     set agent_setup = jsonb_set(pc.agent_setup, '{channel_session_id}', to_jsonb(p_para::text))
   where pc.organization_id = p_org
     and jsonb_typeof(pc.agent_setup) = 'object'
     and pc.agent_setup->>'channel_session_id' = p_de::text;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    v_contagens := v_contagens || jsonb_build_object('prospecting_campaigns.agent_setup', v_n);
  end if;

  -- Selo: se a antiga era a principal, a nova herda e o tira de qualquer outra.
  if v_de.is_principal then
    update public.channel_sessions set is_principal = false
     where organization_id = p_org and is_principal;
    update public.channel_sessions set is_principal = true
     where organization_id = p_org and id = p_para;
    v_contagens := v_contagens || jsonb_build_object('channel_sessions.is_principal', 1);
  end if;

  -- Marca a origem como já transferida: a tela não volta a oferecer "Assumir" dela.
  update public.channel_sessions
     set metadata = coalesce(metadata, '{}'::jsonb)
                    || jsonb_build_object('servicos_transferidos_para', p_para::text,
                                          'servicos_transferidos_em', now())
   where organization_id = p_org and id = p_de;

  perform set_config('deskcomm.transferencia_de_canal', '', true);

  return v_contagens;
end;
$fn$;

revoke execute on function public.fn_transferir_servicos_do_canal(uuid, uuid, uuid) from public, anon;
revoke execute on function public.fn_transferir_servicos_do_canal(uuid, uuid, uuid) from authenticated;
grant execute on function public.fn_transferir_servicos_do_canal(uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
