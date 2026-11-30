-- RADAR DE OPORTUNIDADES E ROTINAS AUTOMÁTICAS DO LEGALE.
--
-- O radar é CALCULADO na hora (renovação chegando, cliente esfriando, módulo
-- que os parecidos usam, proposta sem resposta, negócio parado). O que precisa
-- ficar guardado é só a decisão humana de "dispensar" um alerta — sem isso, o
-- mesmo aviso volta toda vez que a tela abre e o radar vira ruído.
--
-- `radar_dismissals.signal_key` é a chave estável do alerta, no formato
-- `<tipo>:<id>[:<detalhe>]` (ex.: `proposta_sem_resposta:<uuid>`).
-- `dismissed_until` nula = dispensado de vez; com data = volta depois dela.
--
-- `crm_tasks.automation_key` é a marca de quem criou a tarefa por rotina
-- (ex.: `proposta_follow_up:<uuid>`). O índice único parcial é o que torna a
-- rotina idempotente: rodar duas vezes não cria a tarefa duas vezes, nem com
-- duas execuções ao mesmo tempo. Tarefa criada à mão fica com a coluna nula.

create table if not exists public.radar_dismissals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  signal_key text not null check (length(btrim(signal_key)) between 3 and 200),
  dismissed_until date,
  dismissed_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint radar_dismissals_org_key_unique unique (organization_id, signal_key)
);

alter table public.radar_dismissals enable row level security;
drop policy if exists tenant_isolation_radar_dismissals_all on public.radar_dismissals;
create policy tenant_isolation_radar_dismissals_all on public.radar_dismissals
  for all
  using (organization_id in (select public.fn_user_org_ids()) or public.fn_is_platform_admin())
  with check (organization_id in (select public.fn_user_org_ids()) or public.fn_is_platform_admin());

revoke all on table public.radar_dismissals from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.radar_dismissals to authenticated;
grant all on table public.radar_dismissals to service_role;

alter table public.crm_tasks add column if not exists automation_key text;
create unique index if not exists crm_tasks_org_automation_key_unique
  on public.crm_tasks (organization_id, automation_key)
  where automation_key is not null;

do $f$ begin perform public.fn_aplicar_travas_de_suporte(); end $f$;

notify pgrst, 'reload schema';
