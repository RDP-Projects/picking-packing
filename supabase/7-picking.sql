-- Picking and packing. Supabase > SQL Editor > New query > paste everything > Run. Run it once, after file 6.
-- Use the SAME Supabase project as the booking app (Fulfillment): picking needs its logins, printed orders and manual bookings.
begin;

-- 1. One row for each order that someone started picking. A printed or manually booked order without a row here is still "to pick".
create table public.pick_orders (
  shopify_order_id text primary key,
  order_no         text not null,
  state            text not null default 'picking' check (state in ('picking','packing','fulfilment')),
  total            numeric(12,2) not null default 0,       -- order value in rupees, decides the samples
  samples_allowed  smallint not null default 0 check (samples_allowed between 0 and 20),
  started_by       uuid not null references public.staff(id),
  started_at       timestamptz not null default now(),
  picked_by        uuid references public.staff(id),
  picked_at        timestamptz,
  packed_by        uuid references public.staff(id),
  packed_at        timestamptz
);
create index pick_orders_state on public.pick_orders (state);

-- 2. The products of the order: how many are needed and how many are scanned
create table public.pick_items (
  order_id text not null references public.pick_orders(shopify_order_id) on delete cascade,
  line_id  text not null,
  position smallint not null,
  name     text not null,
  sku      text not null default '',
  image    text not null default '',
  needed   integer not null check (needed > 0),
  scanned  integer not null default 0,
  primary key (order_id, line_id),
  check (scanned between 0 and needed)                     -- the database itself refuses to count too many
);

-- 3. Samples put in the order
create table public.pick_samples (
  id        uuid primary key,
  order_id  text not null references public.pick_orders(shopify_order_id) on delete cascade,
  code      text not null,
  name      text not null default '',
  staff_id  uuid not null references public.staff(id),
  added_at  timestamptz not null default now()
);
create index pick_samples_order on public.pick_samples (order_id);

-- 4. Every scan, right or wrong. Nothing here is ever changed.
create table public.pick_scans (
  id         uuid primary key,                             -- made by the phone, so one scan never counts twice
  order_id   text not null references public.pick_orders(shopify_order_id) on delete cascade,
  code       text not null,
  result     text not null check (result in ('matched','too_many','not_required','sample','restart')),
  line_id    text,
  staff_id   uuid not null references public.staff(id),
  scanned_at timestamptz not null default now()
);
create index pick_scans_order on public.pick_scans (order_id);

-- Only the app's server reads and writes these.
alter table public.pick_orders  enable row level security;
alter table public.pick_items   enable row level security;
alter table public.pick_samples enable row level security;
alter table public.pick_scans   enable row level security;
revoke all on public.pick_orders, public.pick_items, public.pick_samples, public.pick_scans from anon, authenticated;
grant all on public.pick_orders, public.pick_items, public.pick_samples, public.pick_scans to service_role;

-- One order with its products and samples
create function public.pick_get(p_order text) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', o.shopify_order_id, 'no', o.order_no, 'state', o.state, 'total', o.total, 'allowed', o.samples_allowed,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.line_id, 'name', i.name, 'sku', i.sku, 'image', i.image, 'needed', i.needed, 'scanned', i.scanned) order by i.position)
      from public.pick_items i where i.order_id = o.shopify_order_id), '[]'),
    'samples', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name) order by s.added_at)
      from public.pick_samples s where s.order_id = o.shopify_order_id), '[]'))
  from public.pick_orders o where o.shopify_order_id = p_order
$$;

-- Every order that can be picked: printed in the booking app, or marked there as booked manually
create view public.pick_ready with (security_invoker = true) as
  select p.shopify_order_id as id, p.order_no as no, c.name as courier, b.created_at as ready_at, false as by_hand
    from public.printed_orders p join public.print_batches b on b.id = p.batch_id join public.couriers c on c.id = p.courier_id where not p.is_reprint
  union all
  select m.shopify_order_id, m.order_no, coalesce(m.service, 'Manual booking'), m.created_at, true
    from public.manual_bookings m where not exists (select 1 from public.printed_orders p where p.shopify_order_id = m.shopify_order_id and not p.is_reprint);
revoke all on public.pick_ready from anon, authenticated;
grant select on public.pick_ready to service_role;

-- The Shopify ID of the order with this number, or null when it is not printed or booked
create function public.pick_find(p_no text) returns text language sql stable security definer set search_path = '' as $$
  select id from public.pick_ready where no = p_no order by by_hand limit 1
$$;

-- The three lists: to pick, packing and packed. Orders printed, booked or packed in the last 30 days.
create function public.pick_lists() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(q) order by q.ready_at, q.no), '[]') from (
    select r.id, r.no, r.courier, r.ready_at, r.by_hand,
      coalesce(o.state, 'to_pick') as state, o.picked_at, o.packed_at, k.name as picked_by, s.name as packed_by,
      coalesce((select sum(i.needed)  from public.pick_items i where i.order_id = r.id), 0) as needed,
      coalesce((select sum(i.scanned) from public.pick_items i where i.order_id = r.id), 0) as scanned,
      (select count(*) from public.pick_samples x where x.order_id = r.id) as samples
    from public.pick_ready r
    left join public.pick_orders o on o.shopify_order_id = r.id
    left join public.staff k on k.id = o.picked_by
    left join public.staff s on s.id = o.packed_by
    where case coalesce(o.state, 'to_pick')
      when 'packing' then true
      when 'fulfilment' then o.packed_at > now() - interval '30 days'
      else r.ready_at > now() - interval '30 days' or o.state is not null end
  ) q
$$;

-- Starts picking, or brings a started order up to date with Shopify. Scans already made are kept.
create function public.pick_open(p_staff uuid, p_order text, p_no text, p_total numeric, p_allowed integer, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_state text;
begin
  insert into public.pick_orders (shopify_order_id, order_no, total, samples_allowed, started_by)
    values (p_order, p_no, p_total, p_allowed, p_staff) on conflict (shopify_order_id) do nothing;
  select state into v_state from public.pick_orders where shopify_order_id = p_order for update;
  if v_state = 'picking' then
    update public.pick_orders set total = p_total, samples_allowed = p_allowed where shopify_order_id = p_order;
    delete from public.pick_items i where i.order_id = p_order and not exists (select 1 from jsonb_array_elements(p_items) x where x->>'id' = i.line_id);
    insert into public.pick_items as i (order_id, line_id, position, name, sku, image, needed)
      select p_order, x->>'id', n, x->>'name', x->>'sku', x->>'image', (x->>'needed')::integer from jsonb_array_elements(p_items) with ordinality as t(x, n)
      on conflict (order_id, line_id) do update set position = excluded.position, name = excluded.name, image = excluded.image, needed = excluded.needed,
        sku = excluded.sku, scanned = least(i.scanned, excluded.needed);
  end if;
  return public.pick_get(p_order);
end $$;

-- Counts one product scan. Two people scanning the same order wait for each other, so nothing is counted wrongly.
create function public.pick_scan(p_staff uuid, p_order text, p_scan uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_state text; v_result text; v_line text; v_code text := upper(trim(p_code));
begin
  select state into v_state from public.pick_orders where shopify_order_id = p_order for update;
  if v_state is null then return jsonb_build_object('result', 'closed'); end if;
  select result, line_id into v_result, v_line from public.pick_scans where id = p_scan and order_id = p_order;
  if v_result is null then
    if v_state <> 'picking' then return jsonb_build_object('result', 'closed', 'order', public.pick_get(p_order)); end if;
    select line_id into v_line from public.pick_items where order_id = p_order and v_code <> '' and upper(trim(sku)) = v_code order by (scanned >= needed), position limit 1;
    if v_line is null then v_result := 'not_required';
    else
      update public.pick_items set scanned = scanned + 1 where order_id = p_order and line_id = v_line and scanned < needed;
      v_result := case when found then 'matched' else 'too_many' end;
    end if;
    insert into public.pick_scans (id, order_id, code, result, line_id, staff_id) values (p_scan, p_order, p_code, v_result, v_line, p_staff);
  end if;
  return jsonb_build_object('result', v_result, 'line', v_line, 'order', public.pick_get(p_order));
end $$;

-- Adds one sample. Only after every product is scanned, and never more than the order allows.
create function public.pick_sample(p_staff uuid, p_order text, p_scan uuid, p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.pick_orders;
begin
  select * into v from public.pick_orders where shopify_order_id = p_order for update;
  if v.state is null then return jsonb_build_object('result', 'closed'); end if;
  if not exists (select 1 from public.pick_scans where id = p_scan) then
    if v.state <> 'picking' then return jsonb_build_object('result', 'closed', 'order', public.pick_get(p_order)); end if;
    if exists (select 1 from public.pick_items where order_id = p_order and scanned < needed) then return jsonb_build_object('result', 'not_ready', 'order', public.pick_get(p_order)); end if;
    if (select count(*) from public.pick_samples where order_id = p_order) >= v.samples_allowed then return jsonb_build_object('result', 'samples_full', 'order', public.pick_get(p_order)); end if;
    insert into public.pick_samples (id, order_id, code, name, staff_id) values (p_scan, p_order, p_code, p_name, p_staff);
    insert into public.pick_scans (id, order_id, code, result, staff_id) values (p_scan, p_order, p_code, 'sample', p_staff);
  end if;
  return jsonb_build_object('result', 'sample', 'order', public.pick_get(p_order));
end $$;
create function public.pick_sample_remove(p_order text, p_sample uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.pick_orders where shopify_order_id = p_order and state = 'picking' for update;
  if found then delete from public.pick_samples where id = p_sample and order_id = p_order; end if;
  return public.pick_get(p_order);
end $$;

-- Moves an order to packing. Refused until every product is scanned.
create function public.pick_finish(p_staff uuid, p_order text) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.pick_orders where shopify_order_id = p_order for update;
  update public.pick_orders set state = 'packing', picked_by = p_staff, picked_at = now()
    where shopify_order_id = p_order and state = 'picking'
      and exists (select 1 from public.pick_items where order_id = p_order)
      and not exists (select 1 from public.pick_items where order_id = p_order and (scanned < needed or trim(sku) = ''));
  return found;
end $$;

-- Starts the scanning again from zero, also for an order sent back from packing. The old scans stay on record.
create function public.pick_restart(p_staff uuid, p_order text) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.pick_orders set state = 'picking', picked_by = null, picked_at = null where shopify_order_id = p_order and state in ('picking','packing');
  if not found then return false; end if;
  update public.pick_items set scanned = 0 where order_id = p_order;
  delete from public.pick_samples where order_id = p_order;
  insert into public.pick_scans (id, order_id, code, result, staff_id) values (gen_random_uuid(), p_order, '', 'restart', p_staff);
  return true;
end $$;

-- Finishes packing for the chosen orders. Gives back the ones that moved.
create function public.pack_finish(p_staff uuid, p_orders text[]) returns jsonb language sql security definer set search_path = '' as $$
  with moved as (update public.pick_orders set state = 'fulfilment', packed_by = p_staff, packed_at = now()
    where shopify_order_id = any(p_orders) and state = 'packing' returning shopify_order_id)
  select coalesce(jsonb_agg(shopify_order_id), '[]') from moved
$$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
    and p.proname in ('pick_get','pick_find','pick_lists','pick_open','pick_scan','pick_sample','pick_sample_remove','pick_finish','pick_restart','pack_finish') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
commit;
