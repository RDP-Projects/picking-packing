-- Remembers the orders marked "Booked manually", so they don't come up again. Run once, after file 1.
begin;
create table public.manual_bookings (
  shopify_order_id text primary key,
  order_no         text not null,
  staff_id         uuid not null references public.staff(id),
  created_at       timestamptz not null default now()
);
create index manual_bookings_staff on public.manual_bookings (staff_id);
alter table public.manual_bookings enable row level security;
revoke all on public.manual_bookings from anon, authenticated;
grant select on public.manual_bookings to authenticated;
grant all on public.manual_bookings to service_role;
create policy "own, admin sees all" on public.manual_bookings for select to authenticated
  using ((select private.is_admin()) or ((select private.is_active()) and staff_id = (select auth.uid())));
commit;
