-- Rubie Nails CRM: clients, booking/club requests, deposits & payments
-- Applied to Supabase project areugkrecpsgygndplfk on 2 Dec 2026.

create table if not exists public.rubie_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.rubie_services (
  slug text primary key,
  name text not null,
  deposit_pence int not null default 0 check (deposit_pence between 0 and 10000),
  sort int not null default 0,
  active boolean not null default true
);

create table if not exists public.rubie_clients (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  full_name text not null check (char_length(full_name) between 2 and 80),
  phone text check (phone is null or char_length(phone) between 7 and 20),
  email text check (email is null or (char_length(email) <= 120 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  birthday_month smallint check (birthday_month between 1 and 12),
  marketing_opt_in boolean not null default false,
  opt_in_at timestamptz,
  source text not null default 'booking' check (source in ('booking','club','contact','walk_in','manual')),
  status text not null default 'new' check (status in ('new','contacted','booked','regular','lapsed','archived')),
  tags text[] not null default '{}',
  visits int not null default 0 check (visits >= 0),
  last_visit date,
  notes text check (notes is null or char_length(notes) <= 2000),
  is_sample boolean not null default false
);
create index if not exists rubie_clients_phone_idx on public.rubie_clients(phone);
create index if not exists rubie_clients_email_idx on public.rubie_clients(email);

create table if not exists public.rubie_requests (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('RN-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,5))),
  created_at timestamptz not null default now(),
  client_id uuid not null references public.rubie_clients(id) on delete cascade,
  kind text not null check (kind in ('booking','club','contact')),
  service_slug text references public.rubie_services(slug) on delete set null,
  preferred_date date,
  preferred_time text check (preferred_time is null or char_length(preferred_time) <= 20),
  message text check (message is null or char_length(message) <= 600),
  status text not null default 'new' check (status in ('new','confirmed','done','cancelled','no_show')),
  deposit_pence int not null default 0,
  deposit_status text not null default 'none' check (deposit_status in ('none','due','paid','demo_paid','cash','waived','refunded')),
  is_sample boolean not null default false
);
create index if not exists rubie_requests_client_idx on public.rubie_requests(client_id);
create index if not exists rubie_requests_created_idx on public.rubie_requests(created_at desc);

create table if not exists public.rubie_payments (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  request_id uuid references public.rubie_requests(id) on delete set null,
  client_id uuid references public.rubie_clients(id) on delete set null,
  kind text not null check (kind in ('deposit','counter')),
  amount_pence int not null check (amount_pence between 50 and 50000),
  status text not null default 'pending' check (status in ('pending','paid','demo_paid','expired','refunded')),
  payer_name text check (payer_name is null or char_length(payer_name) <= 80),
  note text check (note is null or char_length(note) <= 200),
  stripe_session_id text unique,
  paid_at timestamptz,
  is_sample boolean not null default false
);
create index if not exists rubie_payments_created_idx on public.rubie_payments(created_at desc);

create or replace function public.rubie_touch() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists rubie_clients_touch on public.rubie_clients;
create trigger rubie_clients_touch before update on public.rubie_clients for each row execute function public.rubie_touch();

create or replace function public.rubie_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.rubie_admins where user_id = auth.uid());
$$;

alter table public.rubie_admins enable row level security;
alter table public.rubie_services enable row level security;
alter table public.rubie_clients enable row level security;
alter table public.rubie_requests enable row level security;
alter table public.rubie_payments enable row level security;

revoke all on public.rubie_admins, public.rubie_clients, public.rubie_requests, public.rubie_payments from anon;
revoke insert, update, delete on public.rubie_services from anon;

create policy "admins read own admin row" on public.rubie_admins for select to authenticated using (user_id = auth.uid());
create policy "public reads active services" on public.rubie_services for select to anon, authenticated using (active or public.rubie_is_admin());
create policy "admins manage services" on public.rubie_services for all to authenticated using (public.rubie_is_admin()) with check (public.rubie_is_admin());
create policy "admins manage clients" on public.rubie_clients for all to authenticated using (public.rubie_is_admin()) with check (public.rubie_is_admin());
create policy "admins manage requests" on public.rubie_requests for all to authenticated using (public.rubie_is_admin()) with check (public.rubie_is_admin());
create policy "admins manage payments" on public.rubie_payments for all to authenticated using (public.rubie_is_admin()) with check (public.rubie_is_admin());

-- Public capture: one entry point for booking requests, Rubie Club sign-ups and messages.
-- Matches returning clients by phone or email so the CRM keeps one record per person.
create or replace function public.rubie_capture(
  p_kind text, p_name text, p_phone text default null, p_email text default null,
  p_service text default null, p_date date default null, p_time text default null,
  p_message text default null, p_opt_in boolean default false, p_birthday_month int default null,
  p_hp text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_client uuid; v_phone text; v_email text;
  v_name text := btrim(coalesce(p_name, ''));
  v_req public.rubie_requests%rowtype;
  v_deposit int := 0;
begin
  if coalesce(p_hp, '') <> '' then return jsonb_build_object('ok', true); end if;
  if p_kind not in ('booking', 'club', 'contact') then raise exception 'Unknown form type'; end if;
  if char_length(v_name) < 2 or char_length(v_name) > 80 then raise exception 'Add your name (2 to 80 characters)'; end if;

  v_phone := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
  if v_phone like '+44%' then v_phone := '0' || substr(v_phone, 4); end if;
  if v_phone ~ '^44[0-9]{10}$' then v_phone := '0' || substr(v_phone, 3); end if;
  if v_phone is not null and char_length(v_phone) not between 10 and 14 then raise exception 'Check your phone number'; end if;
  v_email := nullif(lower(btrim(coalesce(p_email, ''))), '');
  if v_email is not null and v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Check your email address'; end if;
  if v_phone is null and v_email is null then raise exception 'Add a phone number or email so the salon can reply'; end if;
  if p_kind = 'booking' and v_phone is null then raise exception 'Add a phone number so the salon can confirm your booking'; end if;
  if p_birthday_month is not null and p_birthday_month not between 1 and 12 then p_birthday_month := null; end if;
  if p_date is not null and (p_date < current_date or p_date > current_date + 120) then raise exception 'Pick a date within the next four months'; end if;

  if (select count(*) from public.rubie_requests where created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'The form is busy. Call 07455 353194 instead';
  end if;

  select id into v_client from public.rubie_clients
   where (v_phone is not null and phone = v_phone) or (v_email is not null and email = v_email)
   order by created_at limit 1;

  if v_client is not null and (select count(*) from public.rubie_requests where client_id = v_client and created_at > now() - interval '10 minutes') >= 4 then
    raise exception 'You have already sent a few requests. The salon will be in touch';
  end if;

  if v_client is null then
    insert into public.rubie_clients (full_name, phone, email, birthday_month, marketing_opt_in, opt_in_at, source)
    values (v_name, v_phone, v_email, p_birthday_month, coalesce(p_opt_in, false), case when coalesce(p_opt_in, false) then now() end, p_kind)
    returning id into v_client;
  else
    update public.rubie_clients set
      phone = coalesce(phone, v_phone),
      email = coalesce(email, v_email),
      birthday_month = coalesce(p_birthday_month, birthday_month),
      opt_in_at = case when coalesce(p_opt_in, false) and not marketing_opt_in then now() else opt_in_at end,
      marketing_opt_in = marketing_opt_in or coalesce(p_opt_in, false),
      status = case when status in ('lapsed', 'archived') then 'contacted' else status end
    where id = v_client;
  end if;

  if p_kind = 'booking' and p_service is not null then
    select deposit_pence into v_deposit from public.rubie_services where slug = p_service and active;
    if not found then raise exception 'Pick a service from the list'; end if;
  end if;

  insert into public.rubie_requests (client_id, kind, service_slug, preferred_date, preferred_time, message, deposit_pence, deposit_status)
  values (v_client, p_kind,
          case when p_kind = 'booking' then p_service end,
          case when p_kind = 'booking' then p_date end,
          case when p_kind = 'booking' then left(p_time, 20) end,
          left(nullif(btrim(coalesce(p_message, '')), ''), 600),
          coalesce(v_deposit, 0),
          case when coalesce(v_deposit, 0) > 0 then 'due' else 'none' end)
  returning * into v_req;

  return jsonb_build_object('ok', true, 'request_id', v_req.id, 'ref', v_req.ref, 'deposit_pence', v_req.deposit_pence);
end $$;

revoke all on function public.rubie_capture(text,text,text,text,text,date,text,text,boolean,int,text) from public;
grant execute on function public.rubie_capture(text,text,text,text,text,date,text,text,boolean,int,text) to anon, authenticated;
revoke all on function public.rubie_is_admin() from public;
grant execute on function public.rubie_is_admin() to anon, authenticated;

insert into public.rubie_services (slug, name, deposit_pence, sort) values
  ('acrylic-full-set', 'Acrylic full set', 1000, 10),
  ('acrylic-infill', 'Acrylic infill', 500, 20),
  ('biab', 'BIAB gel', 1000, 30),
  ('shellac-hands', 'Shellac, hands', 500, 40),
  ('shellac-toes', 'Shellac, toes', 500, 50),
  ('nail-art', 'Nail art and design', 500, 60),
  ('manicure', 'Manicure', 500, 70),
  ('pedicure', 'Pedicure', 500, 80),
  ('full-spa-pedicure', 'Full spa pedicure', 1000, 90),
  ('not-sure', 'Not sure yet, help me choose', 0, 100)
on conflict (slug) do nothing;

-- Admin access: create the user in Supabase Auth, then:
-- insert into public.rubie_admins (user_id, email) select id, email from auth.users where email = 'owner@example.com';
