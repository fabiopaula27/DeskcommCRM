-- manifest: **Aviso de mensagem atendente — chave da entrega.** A unique `(organization_id, event_id, alvo)` de `entregas_de_aviso_de_agendamento` passa a valer só para `tipo <> 'atendente'`, e a entrega ao atendente ganha a sua por `(organization_id, event_id, destino)`: uma por evento da linha principal e por número de atendente, sem colidir com o aviso ao dono do mesmo evento.

-- ---- aviso de mensagem atendente: chave da entrega (migration 9123) ----
-- A entrega `tipo = 'atendente'` sai para um `numero`, como o aviso ao dono:
-- a chave `(organization_id, event_id, alvo)` faria o primeiro atendente
-- colidir com o aviso ao dono do MESMO evento, e os demais entre si. A chave do
-- aviso passa a valer só para quem não é atendente, e o atendente ganha a sua,
-- por (evento, destino). A nova nasce ANTES de a antiga sair (update.sh roda
-- sem ON_ERROR_STOP). Fica no fim do baseline de propósito: o bloco da 9060
-- recria a chave antiga a cada reaplicação, e este a retira de novo.
create unique index if not exists entregas_de_aviso_de_agendamento_evento_alvo_aviso_unico
  on public.entregas_de_aviso_de_agendamento (organization_id, event_id, alvo)
  where event_id is not null and tipo <> 'atendente';
create unique index if not exists entregas_de_aviso_de_agendamento_atendente_unico
  on public.entregas_de_aviso_de_agendamento (organization_id, event_id, destino)
  where tipo = 'atendente';
drop index if exists public.entregas_de_aviso_de_agendamento_evento_alvo_unico;
-- ---- fim aviso de mensagem atendente (migration 9123) ----
