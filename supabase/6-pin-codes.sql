-- Pin codes with their courier choices, and the service used for orders booked by hand. Run once, after file 5.
begin;
-- One row for each pin code. choices: courier ids, first choice first.
create table public.pincodes (
  pin        text primary key check (pin ~ '^[1-9][0-9]{5}$'),
  choices    smallint[] not null default '{}',
  no_service boolean not null default false
);
-- Small notes for the app, such as the link of the pin code sheet.
create table public.settings (key text primary key, value text not null, updated_at timestamptz not null default now());

alter table public.pincodes enable row level security;
alter table public.settings enable row level security;
revoke all on public.pincodes, public.settings from anon, authenticated;   -- only the app's server reads and writes these
grant all on public.pincodes, public.settings to service_role;

alter table public.manual_bookings add column if not exists service text;

-- Replaces the whole list in one go. If anything is wrong, the old list stays.
create function public.save_pincodes(p_pins jsonb, p_sheet text)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if jsonb_array_length(p_pins) = 0 then raise exception 'No pin codes'; end if;
  delete from public.pincodes where pin is not null;
  insert into public.pincodes (pin, choices, no_service)
    select x->>'pin', array(select c::smallint from jsonb_array_elements_text(x->'choices') with ordinality as t(c, i) order by i), coalesce((x->>'no_service')::boolean, false)
    from jsonb_array_elements(p_pins) x;
  get diagnostics n = row_count;
  insert into public.settings (key, value, updated_at) values ('pincodes_saved', n::text, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  if p_sheet <> '' then
    insert into public.settings (key, value, updated_at) values ('pincode_sheet', p_sheet, now())
      on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;
  return n;
end $$;
revoke all on function public.save_pincodes(jsonb, text) from public, anon, authenticated;
grant execute on function public.save_pincodes(jsonb, text) to service_role;
commit;
