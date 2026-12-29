-- Remembers when someone changed the courier, so Printed orders can show (O). Run once, after file 1.
begin;
alter table public.printed_orders add column if not exists is_override boolean not null default false;

create or replace function public.save_print(p_staff uuid, p_orders jsonb)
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
      (batch_id, shopify_order_id, order_no, courier_id, payment, order_status, is_reprint, address, is_override)
    values (v_batch, o->>'id', o->>'no', (o->>'courier_id')::smallint, o->>'pay', o->>'ful', v_before, o->'address',
      coalesce((o->>'override')::boolean, false))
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
