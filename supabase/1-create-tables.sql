-- Ramadevi Foods booking app. Supabase > SQL Editor > New query > paste everything > Run. Run it once.
-- The pin code master is not here yet; it will come as file 4 when the sheet is ready.
begin;

-- 1. People who can log in
create table public.staff (
  id         uuid primary key references auth.users(id) on delete restrict,
  name       text not null check (length(trim(name)) between 1 and 80),
  email      text not null unique,
  role       text not null default 'staff' check (role in ('admin','staff')),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- 2. Courier names
create table public.couriers (
  id     smallint generated always as identity primary key,
  name   text not null unique,
  active boolean not null default true
);
insert into public.couriers (name) values
  ('DTDC'), ('Blue Dart'), ('Delhivery'), ('Indian Post'), ('GMS'), ('SMC');

-- 3. One row each time someone presses Print labels
create table public.print_batches (
  id         bigint generated always as identity primary key,
  staff_id   uuid not null references public.staff(id),
  created_at timestamptz not null default now(),
  print_date date generated always as ((created_at at time zone 'Asia/Kolkata')::date) stored
);
create index print_batches_date on public.print_batches (print_date, staff_id);
create index print_batches_staff on public.print_batches (staff_id);

-- 4. One row for each label printed
create table public.printed_orders (
  id               bigint generated always as identity primary key,
  batch_id         bigint not null references public.print_batches(id),
  shopify_order_id text not null,
  order_no         text not null,
  courier_id       smallint not null references public.couriers(id),
  payment          text not null check (payment in ('paid','partial','cod','pending')),
  order_status     text not null check (order_status in ('unfulfilled','on_hold','in_process','partly','scheduled','fulfilled')),
  is_reprint       boolean not null default false,
  address          jsonb   -- what was on the label; cleared after 30 days (file 2)
);
-- The database itself refuses to print the same order twice, unless it is a reprint.
create unique index one_first_print on public.printed_orders (shopify_order_id) where not is_reprint;
create index printed_orders_batch on public.printed_orders (batch_id);
create index printed_orders_courier on public.printed_orders (courier_id);

-- Who is asking?
create schema if not exists private;
create function private.is_active() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.staff where id = auth.uid() and active) $$;
create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.staff where id = auth.uid() and active and role = 'admin') $$;
revoke all on function private.is_active(), private.is_admin() from public;
grant usage on schema private to authenticated;
grant execute on function private.is_active(), private.is_admin() to authenticated;

-- The browser can only read, and only what the rules below allow. All changes go through the app's server.
alter table public.staff          enable row level security;
alter table public.couriers       enable row level security;
alter table public.print_batches  enable row level security;
alter table public.printed_orders enable row level security;
revoke all on public.staff, public.couriers, public.print_batches, public.printed_orders from anon, authenticated;
grant select on public.staff, public.couriers, public.print_batches, public.printed_orders to authenticated;
grant all on public.staff, public.couriers, public.print_batches, public.printed_orders to service_role;

create policy "own login, admin sees all" on public.staff for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));
create policy "staff see couriers" on public.couriers for select to authenticated using ((select private.is_active()));
create policy "own prints, admin sees all" on public.print_batches for select to authenticated
  using ((select private.is_admin()) or ((select private.is_active()) and staff_id = (select auth.uid())));
create policy "own prints, admin sees all" on public.printed_orders for select to authenticated
  using ((select private.is_admin()) or ((select private.is_active()) and exists (
    select 1 from public.print_batches b where b.id = batch_id and b.staff_id = (select auth.uid()))));

-- Saves a print. Only the app's server can call it.
create function public.save_print(p_staff uuid, p_orders jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o jsonb; v_batch bigint; v_id bigint; v_before boolean;
  done jsonb := '[]'; skipped jsonb := '[]';
begin
  if not exists (select 1 from public.staff where id = p_staff and active) then
    raise exception 'This login is not active';
  end if;
  insert into public.print_batches (staff_id) values (p_staff) returning id into v_batch;
  for o in select value from jsonb_array_elements(p_orders) order by value->>'id' loop
    v_before := coalesce((o->>'reprint')::boolean, false) and exists (
      select 1 from public.printed_orders where shopify_order_id = o->>'id' and not is_reprint);
    v_id := null;
    insert into public.printed_orders
      (batch_id, shopify_order_id, order_no, courier_id, payment, order_status, is_reprint, address)
    values (v_batch, o->>'id', o->>'no', (o->>'courier_id')::smallint, o->>'pay', o->>'ful', v_before, o->'address')
    on conflict (shopify_order_id) where not is_reprint do nothing
    returning id into v_id;
    if v_id is null then skipped := skipped || jsonb_build_array(o->>'id');
    else done := done || jsonb_build_array(o->>'id'); end if;
  end loop;
  if jsonb_array_length(done) = 0 then delete from public.print_batches where id = v_batch; end if;
  return jsonb_build_object('printed', done, 'already_printed', skipped);
end $$;
revoke all on function public.save_print(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_print(uuid, jsonb) to service_role;

commit;
