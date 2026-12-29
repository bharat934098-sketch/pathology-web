create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  phone text not null default '',
  role text not null default 'customer' check (role in ('customer', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.tests (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  category text not null,
  description text not null default '',
  sample_type text not null default 'Blood',
  report_time text not null default 'Within 24 hours',
  price numeric(10,2) not null check (price >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.packages (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text not null default '',
  test_ids uuid[] not null default '{}',
  price numeric(10,2) not null check (price >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'Requested'
    check (status in ('Requested', 'Confirmed', 'Sample Collected', 'Processing', 'Ready', 'Cancelled')),
  payment_status text not null default 'Unpaid'
    check (payment_status in ('Unpaid', 'Paid', 'Refunded')),
  total numeric(10,2) not null default 0 check (total >= 0),
  collection_address text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.booking_items (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  test_id uuid references public.tests(id) on delete set null,
  item_name text not null,
  unit_price numeric(10,2) not null check (unit_price >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  storage_path text not null unique,
  is_published boolean not null default false,
  uploaded_at timestamptz not null default now()
);

create index if not exists bookings_user_created_idx on public.bookings(user_id, created_at desc);
create index if not exists booking_items_booking_idx on public.booking_items(booking_id);
create index if not exists reports_user_published_idx on public.reports(user_id, is_published);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  );
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.raw_user_meta_data ->> 'phone', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.set_booking_item_price()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.test_id is not null then
    select t.name, t.price into new.item_name, new.unit_price
    from public.tests t
    where t.id = new.test_id and t.is_active = true;
    if not found then
      raise exception 'Selected test is not available';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists booking_item_price_guard on public.booking_items;
create trigger booking_item_price_guard
  before insert on public.booking_items
  for each row execute function public.set_booking_item_price();

create or replace function public.refresh_booking_total()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.bookings b
    set total = coalesce((select sum(bi.unit_price) from public.booking_items bi where bi.booking_id = old.booking_id), 0)
    where b.id = old.booking_id;
    return null;
  end if;
  if tg_op = 'UPDATE' and old.booking_id <> new.booking_id then
    update public.bookings b
    set total = coalesce((select sum(bi.unit_price) from public.booking_items bi where bi.booking_id = old.booking_id), 0)
    where b.id = old.booking_id;
  end if;
  update public.bookings b
  set total = coalesce((select sum(bi.unit_price) from public.booking_items bi where bi.booking_id = new.booking_id), 0)
  where b.id = new.booking_id;
  return null;
end;
$$;

drop trigger if exists booking_items_recalculate_total on public.booking_items;
create trigger booking_items_recalculate_total
  after insert or update or delete on public.booking_items
  for each row execute function public.refresh_booking_total();

create or replace function public.create_booking(
  p_test_ids uuid[],
  p_collection_address text default '',
  p_notes text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_booking_id uuid;
  requested_count integer;
  available_count integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in is required to create a booking';
  end if;
  if p_test_ids is null or cardinality(p_test_ids) = 0 then
    raise exception 'Choose at least one test';
  end if;
  select count(distinct selected.id) into requested_count
  from unnest(p_test_ids) as selected(id);
  select count(*) into available_count
  from public.tests t
  where t.id = any(p_test_ids) and t.is_active = true;
  if requested_count <> available_count then
    raise exception 'One or more selected tests are no longer available';
  end if;

  insert into public.bookings (user_id, collection_address, notes)
  values ((select auth.uid()), coalesce(p_collection_address, ''), coalesce(p_notes, ''))
  returning id into created_booking_id;

  insert into public.booking_items (booking_id, test_id, item_name, unit_price)
  select created_booking_id, t.id, t.name, t.price
  from public.tests t
  where t.id = any(p_test_ids) and t.is_active = true;

  return created_booking_id;
end;
$$;
revoke all on function public.create_booking(uuid[], text, text) from public;
grant execute on function public.create_booking(uuid[], text, text) to authenticated;

alter table public.profiles enable row level security;
alter table public.tests enable row level security;
alter table public.packages enable row level security;
alter table public.bookings enable row level security;
alter table public.booking_items enable row level security;
alter table public.reports enable row level security;

drop policy if exists "Profiles readable by owner or admin" on public.profiles;
create policy "Profiles readable by owner or admin" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "Customers update own non-admin profile" on public.profiles;
create policy "Customers update own non-admin profile" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()))
  with check ((id = (select auth.uid()) and role = 'customer') or (select public.is_admin()));
drop policy if exists "Admins manage profiles" on public.profiles;
create policy "Admins manage profiles" on public.profiles
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "Public reads active tests" on public.tests;
create policy "Public reads active tests" on public.tests
  for select to anon, authenticated using (is_active = true or (select public.is_admin()));
drop policy if exists "Admins manage tests" on public.tests;
create policy "Admins manage tests" on public.tests
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "Public reads active packages" on public.packages;
create policy "Public reads active packages" on public.packages
  for select to anon, authenticated using (is_active = true or (select public.is_admin()));
drop policy if exists "Admins manage packages" on public.packages;
create policy "Admins manage packages" on public.packages
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "Customers read own bookings" on public.bookings;
create policy "Customers read own bookings" on public.bookings
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "Customers create own requested bookings" on public.bookings;
create policy "Customers create own requested bookings" on public.bookings
  for insert to authenticated
  with check (user_id = (select auth.uid()) and status = 'Requested' and payment_status = 'Unpaid');
drop policy if exists "Admins manage bookings" on public.bookings;
create policy "Admins manage bookings" on public.bookings
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "Customers read own booking items" on public.booking_items;
create policy "Customers read own booking items" on public.booking_items
  for select to authenticated using (
    exists (select 1 from public.bookings b where b.id = booking_id and b.user_id = (select auth.uid()))
    or (select public.is_admin())
  );
drop policy if exists "Customers add items to own requested booking" on public.booking_items;
create policy "Customers add items to own requested booking" on public.booking_items
  for insert to authenticated with check (
    test_id is not null
    and
    exists (
      select 1 from public.bookings b
      where b.id = booking_id and b.user_id = (select auth.uid()) and b.status = 'Requested'
    )
  );
drop policy if exists "Admins manage booking items" on public.booking_items;
create policy "Admins manage booking items" on public.booking_items
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "Customers read own published reports" on public.reports;
create policy "Customers read own published reports" on public.reports
  for select to authenticated using (
    (user_id = (select auth.uid()) and is_published = true) or (select public.is_admin())
  );
drop policy if exists "Admins manage reports" on public.reports;
create policy "Admins manage reports" on public.reports
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

insert into public.tests (name, category, description, sample_type, report_time, price) values
  ('Complete Blood Count (CBC)', 'Hematology', 'Measures blood cells, hemoglobin and platelets.', 'Blood', 'Same day', 450),
  ('Fasting Blood Sugar', 'Biochemistry', 'Blood glucose measured after fasting.', 'Blood', 'Same day', 120),
  ('HbA1c', 'Diabetes', 'Average blood glucose over the past 2–3 months.', 'Blood', 'Same day', 450),
  ('Lipid Profile', 'Biochemistry', 'Cholesterol and triglyceride assessment.', 'Blood', 'Same day', 650),
  ('Liver Function Test (LFT)', 'Biochemistry', 'Panel evaluating liver enzymes and proteins.', 'Blood', 'Same day', 700),
  ('Kidney Function Test (KFT)', 'Biochemistry', 'Panel evaluating kidney function and electrolytes.', 'Blood', 'Same day', 650),
  ('Thyroid Profile (T3, T4, TSH)', 'Endocrinology', 'Thyroid hormone assessment.', 'Blood', 'Within 24 hours', 550),
  ('Vitamin D (25-OH)', 'Vitamins', 'Measures the level of vitamin D in blood.', 'Blood', 'Within 24 hours', 900),
  ('Urine Routine & Microscopy', 'Urinalysis', 'Routine urine examination and microscopy.', 'Urine', 'Same day', 200),
  ('ESR', 'Hematology', 'Erythrocyte sedimentation rate test.', 'Blood', 'Same day', 180)
on conflict (name) do nothing;

insert into public.packages (name, description, test_ids, price) values
  ('Essential Wellness', 'A practical baseline health screen: CBC, blood sugar, kidney and liver markers.', array[
    (select id from public.tests where name = 'Complete Blood Count (CBC)'),
    (select id from public.tests where name = 'Fasting Blood Sugar'),
    (select id from public.tests where name = 'Kidney Function Test (KFT)'),
    (select id from public.tests where name = 'Liver Function Test (LFT)')
  ], 1599),
  ('Diabetes Care', 'Monitor blood sugar and common metabolic risk markers.', array[
    (select id from public.tests where name = 'Fasting Blood Sugar'),
    (select id from public.tests where name = 'HbA1c'),
    (select id from public.tests where name = 'Lipid Profile'),
    (select id from public.tests where name = 'Kidney Function Test (KFT)')
  ], 1499)
on conflict (name) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reports', 'reports', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf'];

drop policy if exists "Admins upload report PDFs" on storage.objects;
create policy "Admins upload report PDFs" on storage.objects
  for insert to authenticated with check (bucket_id = 'reports' and (select public.is_admin()));
drop policy if exists "Admins update report PDFs" on storage.objects;
create policy "Admins update report PDFs" on storage.objects
  for update to authenticated using (bucket_id = 'reports' and (select public.is_admin()))
  with check (bucket_id = 'reports' and (select public.is_admin()));
drop policy if exists "Admins delete report PDFs" on storage.objects;
create policy "Admins delete report PDFs" on storage.objects
  for delete to authenticated using (bucket_id = 'reports' and (select public.is_admin()));
drop policy if exists "Owners read published report PDFs" on storage.objects;
create policy "Owners read published report PDFs" on storage.objects
  for select to authenticated using (
    bucket_id = 'reports'
    and exists (
      select 1 from public.reports r
      where r.storage_path = name and r.user_id = (select auth.uid()) and r.is_published = true
    )
  );
