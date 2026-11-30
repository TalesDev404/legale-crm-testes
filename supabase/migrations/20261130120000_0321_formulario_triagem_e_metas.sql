-- FORMULÁRIO DO SITE + TRIAGEM, E METAS COMERCIAIS POR PESSOA.
--
-- `site_inquiries` — o pedido que chega pelo formulário público. NÃO vira
-- negócio na hora: entra numa fila de triagem com nota de aderência (0–100) e
-- os motivos da nota, e alguém aprova (cria empresa + contato + negócio) ou
-- recusa (com motivo). Lead de site sem triagem enche o funil de curioso, e o
-- funil é a régua do pipeline ponderado.
--   - `score_reasons` guarda os motivos que somaram a nota, para a tela mostrar
--     "por que 72" — nota sem motivo vira número que ninguém confia;
--   - `lead_id`/`account_id` são preenchidos na aprovação (FK composta com a
--     organização, como nas demais tabelas do Legale);
--   - `remote_ip`/`user_agent` ficam para investigar abuso do formulário.
--
-- `sales_goals` — a meta do trimestre de cada pessoa: mensalidade ganha,
-- negócios ganhos, reuniões e propostas. O REALIZADO não é guardado: é
-- calculado dos negócios, atividades e propostas (doutrina DIRC: calcular).

create table if not exists public.site_inquiries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  status text not null default 'pendente' check (status in ('pendente', 'aprovado', 'recusado')),
  source text not null default 'formulario' check (source in ('formulario', 'agendamento')),
  name text not null check (length(btrim(name)) between 2 and 200),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text,
  company_name text not null check (length(btrim(company_name)) between 2 and 200),
  client_kind text check (client_kind is null or client_kind in ('escritorio', 'departamento_juridico')),
  team_size text check (team_size is null or team_size in ('1', '2-5', '6-20', '21-50', '51+')),
  state text check (state is null or state ~ '^[A-Z]{2}$'),
  city text,
  modules text[] not null default '{}'::text[],
  how_found text check (how_found is null or how_found in ('indicacao', 'google', 'redes_sociais', 'evento', 'outro')),
  referral_name text,
  message text check (message is null or length(message) <= 4000),
  utm jsonb not null default '{}'::jsonb,
  score smallint not null default 0 check (score between 0 and 100),
  score_reasons jsonb not null default '[]'::jsonb,
  suggested_owner_user_id uuid references auth.users(id) on delete set null,
  decided_by_user_id uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  reject_reason text,
  lead_id uuid,
  account_id uuid,
  remote_ip inet,
  user_agent text,
  created_at timestamptz not null default now(),
  constraint site_inquiries_recusa_tem_motivo
    check (status <> 'recusado' or length(btrim(coalesce(reject_reason, ''))) >= 3)
);

do $f$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.site_inquiries'::regclass and conname = 'site_inquiries_org_lead_fkey'
  ) then
    alter table public.site_inquiries
      add constraint site_inquiries_org_lead_fkey
      foreign key (organization_id, lead_id) references public.crm_leads (organization_id, id)
      on delete set null (lead_id);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.site_inquiries'::regclass and conname = 'site_inquiries_org_account_fkey'
  ) then
    alter table public.site_inquiries
      add constraint site_inquiries_org_account_fkey
      foreign key (organization_id, account_id) references public.customer_accounts (organization_id, id)
      on delete set null (account_id);
  end if;
end $f$;

create index if not exists site_inquiries_org_status_idx
  on public.site_inquiries (organization_id, status, created_at desc);

alter table public.site_inquiries enable row level security;
drop policy if exists tenant_isolation_site_inquiries_all on public.site_inquiries;
create policy tenant_isolation_site_inquiries_all on public.site_inquiries
  for all
  using (organization_id in (select public.fn_user_org_ids()) or public.fn_is_platform_admin())
  with check (organization_id in (select public.fn_user_org_ids()) or public.fn_is_platform_admin());

revoke all on table public.site_inquiries from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.site_inquiries to authenticated;
grant all on table public.site_inquiries to service_role;

create table if not exists public.sales_goals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  quarter_start date not null
    check (extract(day from quarter_start) = 1 and extract(month from quarter_start) in (1, 4, 7, 10)),
  target_won_mrr_cents bigint check (target_won_mrr_cents is null or target_won_mrr_cents >= 0),
  target_won_deals integer check (target_won_deals is null or target_won_deals >= 0),
  target_meetings integer check (target_meetings is null or target_meetings >= 0),
  target_proposals integer check (target_proposals is null or target_proposals >= 0),
  updated_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sales_goals_org_user_quarter_unique unique (organization_id, user_id, quarter_start)
);

alter table public.sales_goals enable row level security;
drop policy if exists tenant_isolation_sales_goals_all on public.sales_goals;
create policy tenant_isolation_sales_goals_all on public.sales_goals
  for all
  using (organization_id in (select public.fn_user_org_ids()) or public.fn_is_platform_admin())
  with check (organization_id in (select public.fn_user_org_ids()) or public.fn_is_platform_admin());

revoke all on table public.sales_goals from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.sales_goals to authenticated;
grant all on table public.sales_goals to service_role;

do $f$ begin perform public.fn_aplicar_travas_de_suporte(); end $f$;

notify pgrst, 'reload schema';
